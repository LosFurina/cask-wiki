import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectTags } from "../src/tags.js";

function page(tags: string[], path: string): string {
  return `---
type: concept
domain: [general]
title: "${path}"
created: 2026-06-22
updated: 2026-06-22
sources: []
source_count: 0
related: []
tags: [${tags.map((t) => `"${t}"`).join(", ")}]
status: active
confidence: medium
published: false
visibility: private
---
# ${path}
`;
}

describe("collectTags", () => {
  it("aggregates tags with counts and pages", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-tags-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page(["shell", "tmux"], "a"), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page(["shell"], "b"), "utf8");
    const tags = await collectTags(root);
    const shell = tags.find((t) => t.tag === "shell");
    expect(shell?.count).toBe(2);
    expect(shell?.pages.sort()).toEqual(["wiki/general/concepts/a.md", "wiki/general/concepts/b.md"]);
  });
});
