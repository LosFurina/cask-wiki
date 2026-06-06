import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import matter from "gray-matter";
import fg from "fast-glob";
import { slugFromWikiPath, titleFromWikiPath } from "./slug.js";
import { validateWikiPage } from "./schema.js";

interface PublishablePage {
  wikiPath: string;
  slug: string;
  markdown: string;
  related: string[];
}

interface Relations {
  pages: Record<string, { related: string[]; backlinks: string[]; sources: string[] }>;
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
const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md"]);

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

  const relations: Relations = { pages: {} };
  for (const page of publishable) {
    const validation = validateWikiPage(page.markdown, page.wikiPath);
    const related = page.related.map((target) => slugByWikiPath.get(target) ?? slugFromWikiPath(target));
    relations.pages[page.slug] = {
      related,
      backlinks: [],
      sources: validation.page?.sources ?? []
    };
  }

  for (const [slug, relation] of Object.entries(relations.pages)) {
    for (const relatedSlug of relation.related) {
      if (relations.pages[relatedSlug] && !relations.pages[relatedSlug].backlinks.includes(slug)) {
        relations.pages[relatedSlug].backlinks.push(slug);
      }
    }
  }

  written.push("relations.json");
  if (!options.dryRun) {
    await writeText(join(out, "relations.json"), `${JSON.stringify(relations, null, 2)}\n`);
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
