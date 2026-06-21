import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import matter from "gray-matter";

export interface RelationEntry {
  related: string[];
  backlinks: string[];
  sources: string[];
}

export interface Relations {
  version: number;
  builtAt: number;
  pages: Record<string, RelationEntry>;
}

const MANAGEMENT_PAGES = new Set([
  "wiki/index.md",
  "wiki/log.md",
  "wiki/hot.md",
  "wiki/maps/dashboard.md",
]);

async function findWikiFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relPath = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(relPath);
      } else if (entry.isFile() && entry.name.endsWith(".md") && !MANAGEMENT_PAGES.has(relPath)) {
        files.push(relPath);
      }
    }
  }
  await walk("wiki");
  return files.sort();
}

export async function buildRelations(root: string): Promise<Relations> {
  const files = await findWikiFiles(root);
  const pages: Record<string, RelationEntry> = {};

  for (const file of files) {
    let parsed;
    try {
      parsed = matter(await readFile(join(root, file), "utf8"));
    } catch {
      continue;
    }
    const data = parsed.data ?? {};
    const related = Array.isArray(data.related) ? data.related.filter((x: unknown): x is string => typeof x === "string") : [];
    const sources = Array.isArray(data.sources) ? data.sources.filter((x: unknown): x is string => typeof x === "string") : [];
    pages[file] = { related, backlinks: [], sources };
  }

  for (const [path, entry] of Object.entries(pages)) {
    for (const target of entry.related) {
      if (pages[target] && !pages[target].backlinks.includes(path)) {
        pages[target].backlinks.push(path);
      }
    }
  }

  return {
    version: 1,
    builtAt: Date.now(),
    pages,
  };
}
