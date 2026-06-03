import { mkdir, readFile, writeFile } from "node:fs/promises";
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

const wikilinkPattern = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g;
const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md"]);

async function writeText(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
}

export async function publishVault(root: string, out: string): Promise<void> {
  const wikiFiles = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const publishable: PublishablePage[] = [];
  const slugByWikiPath = new Map<string, string>();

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
    await writeText(join(out, "wiki", `${page.slug}.md`), exported);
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

  await writeText(join(out, "relations.json"), `${JSON.stringify(relations, null, 2)}\n`);
}
