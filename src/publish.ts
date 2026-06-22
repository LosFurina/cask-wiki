import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import matter from "gray-matter";
import fg from "fast-glob";
import { slugFromWikiPath, titleFromWikiPath } from "./slug.js";
import { validateWikiPage } from "./schema.js";
import { buildRelations, type Relations } from "./relations.js";
import { generateRssFeed, generateSitemap, generateSiteSearchIndex, type FeedPage } from "./feed.js";
import { loadIndex } from "./search.js";

interface PublishablePage {
  wikiPath: string;
  slug: string;
  markdown: string;
  related: string[];
}

export interface PublishOptions {
  dryRun?: boolean;
  clean?: boolean;
}

export interface PublishResult {
  written: string[];
  removed: string[];
}

const wikilinkPattern = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g;
const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"]);

async function writeText(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
}

async function listExportedWikiMarkdown(out: string): Promise<string[]> {
  try {
    const entries = await readdir(join(out, "wiki"), { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => `wiki/${entry.name}`)
      .sort();
  } catch {
    return [];
  }
}

export async function publishVault(root: string, out: string, options: PublishOptions = {}): Promise<PublishResult> {
  const wikiFiles = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const publishable: PublishablePage[] = [];
  const slugByWikiPath = new Map<string, string>();
  const written: string[] = [];
  const removed: string[] = [];

  for (const wikiPath of wikiFiles) {
    if (managementPages.has(wikiPath)) {
      continue;
    }

    const markdown = await readFile(join(root, wikiPath), "utf8");
    const validation = validateWikiPage(markdown, wikiPath);
    if (!validation.page || validation.diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
      continue;
    }
    if (!validation.page.published || validation.page.visibility !== "public") {
      continue;
    }

    const slug = validation.page.slug ?? slugFromWikiPath(wikiPath);
    slugByWikiPath.set(wikiPath, slug);
    publishable.push({
      wikiPath,
      slug,
      markdown,
      related: validation.page.related
    });
  }

  for (const page of publishable) {
    const parsed = matter(page.markdown);
    const rewritten = parsed.content.replace(wikilinkPattern, (_match, target: string, label?: string) => {
      const slug = slugByWikiPath.get(target) ?? slugFromWikiPath(target);
      const text = label ?? titleFromWikiPath(target);
      return `[${text}](/wiki/${slug}/)`;
    });
    const exported = matter.stringify(rewritten.trimStart(), parsed.data);
    const relativeOut = `wiki/${page.slug}.md`;
    written.push(relativeOut);
    if (!options.dryRun) {
      await writeText(join(out, relativeOut), exported);
    }
  }

  const allRelations = await buildRelations(root);
  const publishableSlugs = new Set(publishable.map((p) => p.slug));
  const relations: Relations = { version: 1, builtAt: allRelations.builtAt, pages: {} };
  for (const page of publishable) {
    const related = page.related.map((target) => slugByWikiPath.get(target) ?? slugFromWikiPath(target));
    const entry = allRelations.pages[page.wikiPath];
    relations.pages[page.slug] = {
      related,
      backlinks: (entry?.backlinks ?? [])
        .map((target) => slugByWikiPath.get(target) ?? slugFromWikiPath(target))
        .filter((slug) => publishableSlugs.has(slug)),
      sources: entry?.sources ?? [],
    };
  }

  written.push("relations.json");
  if (!options.dryRun) {
    await writeText(join(out, "relations.json"), `${JSON.stringify(relations, null, 2)}\n`);
  }

  // RSS feed
  const feedPages: FeedPage[] = publishable.map((p) => {
    const validation = validateWikiPage(p.markdown, p.wikiPath);
    return {
      slug: p.slug,
      title: validation.page?.title ?? p.slug,
      updated: typeof validation.page?.updated === "string" ? validation.page.updated : new Date().toISOString(),
      visibility: validation.page?.visibility ?? "private",
      published: validation.page?.published ?? false,
      body: p.markdown,
    };
  });
  written.push("feed.xml");
  if (!options.dryRun) {
    await writeText(join(out, "feed.xml"), generateRssFeed(feedPages, "https://example.com"));
  }

  // Sitemap
  written.push("sitemap.xml");
  if (!options.dryRun) {
    await writeText(join(out, "sitemap.xml"), generateSitemap(feedPages, "https://example.com"));
  }

  // Site search index (slim)
  written.push("search-index.json");
  if (!options.dryRun) {
    const index = await loadIndex(root);
    const slim = index ? generateSiteSearchIndex(index) : { terms: {}, docs: {} };
    await writeText(join(out, "search-index.json"), `${JSON.stringify(slim, null, 2)}\n`);
  }

  if (options.clean) {
    const expected = new Set(written.filter((path) => path.startsWith("wiki/")));
    for (const existing of await listExportedWikiMarkdown(out)) {
      if (!expected.has(existing)) {
        removed.push(existing);
        if (!options.dryRun) {
          await rm(join(out, existing), { force: true });
        }
      }
    }
  }

  return { written, removed };
}
