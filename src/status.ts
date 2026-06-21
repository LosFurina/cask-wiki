import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";
import { readIngestState } from "./ingest-state.js";

export interface StatusFailedItem {
  path: string;
  status: string;
  updatedAt: number;
  error?: string;
}

export interface StatusReport {
  failedItems: StatusFailedItem[];
  uningestedRaw: string[];
  allCaughtUp: boolean;
}

export async function collectStatus(root: string): Promise<StatusReport> {
  const state = await readIngestState(root);
  const failedItems: StatusFailedItem[] = Object.entries(state.items)
    .filter(([, item]) => item.status !== "done")
    .map(([path, item]) => ({
      path,
      status: item.status,
      updatedAt: item.updatedAt,
      ...(item.error ? { error: item.error } : {}),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const rawFiles = await fg("raw/**/*.md", { cwd: root, onlyFiles: true });
  const referencedSources = new Set<string>();
  const wikiFiles = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const managementPages = new Set([
    "wiki/index.md",
    "wiki/log.md",
    "wiki/hot.md",
    "wiki/maps/dashboard.md",
  ]);
  for (const wikiPath of wikiFiles) {
    if (managementPages.has(wikiPath)) continue;
    try {
      const parsed = matter(await readFile(join(root, wikiPath), "utf8"));
      if (Array.isArray(parsed.data.sources)) {
        for (const s of parsed.data.sources) {
          if (typeof s === "string") referencedSources.add(s);
        }
      }
    } catch { /* skip */ }
  }
  const uningestedRaw = rawFiles.filter((p) => !referencedSources.has(p)).sort();

  const allCaughtUp = failedItems.length === 0 && uningestedRaw.length === 0;
  return { failedItems, uningestedRaw, allCaughtUp };
}
