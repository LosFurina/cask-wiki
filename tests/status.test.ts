import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectStatus } from "../src/status.js";
import { setIngestStatus } from "../src/ingest-state.js";

describe("collectStatus", () => {
  it("reports failed/pending items and uningested raw", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-status-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "raw/general/articles/b.md"), "# b", "utf8");
    // b is ingested (referenced), a is not
    await writeFile(join(root, "wiki/general/concepts/b.md"), `---
type: concept
domain: [general]
title: "b"
created: 2026-06-22
updated: 2026-06-22
sources:
  - raw/general/articles/b.md
source_count: 1
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# b
`, "utf8");
    await setIngestStatus(root, "raw/general/articles/c.md", "failed", { error: "exit 1" });

    const report = await collectStatus(root);
    expect(report.failedItems.map((i) => i.path)).toContain("raw/general/articles/c.md");
    expect(report.uningestedRaw).toContain("raw/general/articles/a.md");
    expect(report.allCaughtUp).toBe(false);
  });

  it("allCaughtUp when nothing failed and all raw ingested", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-status-ok-"));
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/a.md"), `---
type: concept
domain: [general]
title: "a"
created: 2026-06-22
updated: 2026-06-22
sources:
  - raw/general/articles/a.md
source_count: 1
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# a
`, "utf8");
    const report = await collectStatus(root);
    expect(report.allCaughtUp).toBe(true);
    expect(report.failedItems).toEqual([]);
    expect(report.uningestedRaw).toEqual([]);
  });
});
