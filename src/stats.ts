import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";
import { loadIndex } from "./search.js";
import { readIngestState } from "./ingest-state.js";

export const STALE_DAYS = 30;
const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"]);

export interface StatsReport {
  pages: number;
  byType: Record<string, number>;
  byDomain: Record<string, number>;
  byStatus: Record<string, number>;
  topTags: { tag: string; count: number }[];
  stalePages: string[];
  ingestActivity: { runs: number; filesIngested: number; failed: number };
  indexDocs: number;
  indexBuiltAt: number;
}

async function countRuns(root: string): Promise<{ runs: number; filesIngested: number }> {
  const runsDir = join(root, ".cask", "runs");
  let runs = 0;
  let filesIngested = 0;
  try {
    const entries = await readdir(runsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      runs++;
      try {
        const run = JSON.parse(await readFile(join(runsDir, entry.name, "run.json"), "utf8"));
        if (Array.isArray(run.rawTargets)) filesIngested += run.rawTargets.length;
      } catch { /* skip */ }
    }
  } catch { /* no runs */ }
  return { runs, filesIngested };
}

export async function collectStats(root: string): Promise<StatsReport> {
  const files = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const byType: Record<string, number> = {};
  const byDomain: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  const tagCounts = new Map<string, number>();
  const stalePages: string[] = [];
  const staleMs = STALE_DAYS * 86400000;
  let pages = 0;

  for (const wikiPath of files) {
    if (managementPages.has(wikiPath)) continue;
    let parsed;
    try {
      parsed = matter(await readFile(join(root, wikiPath), "utf8"));
    } catch { continue; }
    const data = parsed.data ?? {};
    pages++;
    const type = typeof data.type === "string" ? data.type : "unknown";
    byType[type] = (byType[type] ?? 0) + 1;
    if (Array.isArray(data.domain)) {
      for (const d of data.domain) {
        if (typeof d === "string") byDomain[d] = (byDomain[d] ?? 0) + 1;
      }
    }
    const status = typeof data.status === "string" ? data.status : "unknown";
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    if (Array.isArray(data.tags)) {
      for (const t of data.tags) {
        if (typeof t === "string") tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
      }
    }
    const updatedRaw = data.updated;
    if (updatedRaw !== undefined && updatedRaw !== null) {
      const t = updatedRaw instanceof Date ? updatedRaw.getTime() : new Date(String(updatedRaw)).getTime();
      if (!Number.isNaN(t) && Date.now() - t > staleMs) stalePages.push(wikiPath);
    }
  }

  const topTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const index = await loadIndex(root);
  const runsMeta = await countRuns(root);
  const ingestState = await readIngestState(root);
  const failed = Object.values(ingestState.items).filter((i) => i.status === "failed").length;
  const ingestActivity = { runs: runsMeta.runs, filesIngested: runsMeta.filesIngested, failed };

  return {
    pages,
    byType,
    byDomain,
    byStatus,
    topTags,
    stalePages: stalePages.sort(),
    ingestActivity,
    indexDocs: index?.totalDocs ?? 0,
    indexBuiltAt: index?.builtAt ?? 0,
  };
}
