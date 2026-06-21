import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectStats } from "../src/stats.js";

function page(type: string, title: string, opts: { domain?: string; tags?: string[]; status?: string; updated?: string; path: string }): string {
  return `---
type: ${type}
domain: [${opts.domain ?? "general"}]
title: "${title}"
created: 2026-06-01
updated: ${opts.updated ?? "2026-06-22"}
sources: []
source_count: 0
related: []
tags: [${(opts.tags ?? []).map((t) => `"${t}"`).join(", ")}]
status: ${opts.status ?? "active"}
confidence: medium
published: false
visibility: private
---
# ${title}
`;
}

describe("collectStats", () => {
  it("counts pages by type/domain/status and aggregates tags", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-stats-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "wiki/general/entities"), { recursive: true });
    await mkdir(join(root, "wiki/work/concepts"), { recursive: true });
    await mkdir(join(root, ".cask"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("concept", "a", { path: "wiki/general/concepts/a.md", tags: ["shell", "tmux"] }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page("concept", "b", { path: "wiki/general/concepts/b.md", tags: ["shell"], status: "stub" }), "utf8");
    await writeFile(join(root, "wiki/general/entities/c.md"), page("entity", "c", { path: "wiki/general/entities/c.md", tags: ["tmux"] }), "utf8");
    await writeFile(join(root, "wiki/work/concepts/d.md"), page("concept", "d", { path: "wiki/work/concepts/d.md", domain: "work", tags: [] }), "utf8");

    const stats = await collectStats(root);
    expect(stats.pages).toBe(4);
    expect(stats.byType.concept).toBe(3);
    expect(stats.byType.entity).toBe(1);
    expect(stats.byDomain.general).toBe(3);
    expect(stats.byDomain.work).toBe(1);
    expect(stats.byStatus.active).toBe(3);
    expect(stats.byStatus.stub).toBe(1);
    expect(stats.topTags.find((t) => t.tag === "shell")?.count).toBe(2);
  });

  it("counts stale pages older than 30 days", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-stats-stale-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    const oldDate = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
    await writeFile(join(root, "wiki/general/concepts/old.md"), page("concept", "old", { path: "wiki/general/concepts/old.md", updated: oldDate }), "utf8");
    const stats = await collectStats(root);
    expect(stats.stalePages).toContain("wiki/general/concepts/old.md");
  });
});
