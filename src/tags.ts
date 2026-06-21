import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";

const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"]);

export interface TagInfo {
  tag: string;
  count: number;
  pages: string[];
}

export async function collectTags(root: string): Promise<TagInfo[]> {
  const files = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const tagMap = new Map<string, string[]>();
  for (const wikiPath of files) {
    if (managementPages.has(wikiPath)) continue;
    try {
      const parsed = matter(await readFile(join(root, wikiPath), "utf8"));
      if (Array.isArray(parsed.data.tags)) {
        for (const t of parsed.data.tags) {
          if (typeof t !== "string") continue;
          if (!tagMap.has(t)) tagMap.set(t, []);
          tagMap.get(t)!.push(wikiPath);
        }
      }
    } catch { /* skip */ }
  }
  return [...tagMap.entries()]
    .map(([tag, pages]) => ({ tag, count: pages.length, pages: pages.sort() }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
