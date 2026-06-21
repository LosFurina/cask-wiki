import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRelations } from "../src/relations.js";

function page(title: string, opts: { related?: string[]; sources?: string[]; path: string }): string {
  const related = opts.related ?? [];
  const sources = opts.sources ?? [];
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources:
${sources.map((s) => `  - ${s}`).join("\n")}
source_count: ${sources.length}
related: [${related.map((r) => `"${r}"`).join(", ")}]
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
body
`;
}

describe("buildRelations", () => {
  it("computes related, backlinks, sources and excludes management pages", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-rel-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "wiki/general/maps"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "raw/general/articles/b.md"), "# b", "utf8");

    // tmux -> terminal (related), sources a
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"],
      sources: ["raw/general/articles/a.md"]
    }), "utf8");
    // terminal (no related), sources b
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md",
      sources: ["raw/general/articles/b.md"]
    }), "utf8");
    // management page should be excluded
    await mkdir(join(root, "wiki"), { recursive: true });
    await writeFile(join(root, "wiki/index.md"), "---\ntype: map\ndomain: [general]\ntitle: index\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# Index\n", "utf8");

    const rel = await buildRelations(root);

    expect(Object.keys(rel.pages).sort()).toEqual([
      "wiki/general/concepts/terminal.md",
      "wiki/general/concepts/tmux.md"
    ]);
    expect(rel.pages["wiki/general/concepts/tmux.md"].related).toEqual(["wiki/general/concepts/terminal.md"]);
    expect(rel.pages["wiki/general/concepts/tmux.md"].sources).toEqual(["raw/general/articles/a.md"]);
    expect(rel.pages["wiki/general/concepts/terminal.md"].backlinks).toEqual(["wiki/general/concepts/tmux.md"]);
    expect(rel.version).toBe(1);
    expect(rel.builtAt).toBeGreaterThan(0);
  });

  it("handles self-references and cycles without crashing", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-rel-cycle-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("a", {
      path: "wiki/general/concepts/a.md",
      related: ["wiki/general/concepts/b.md", "wiki/general/concepts/a.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page("b", {
      path: "wiki/general/concepts/b.md",
      related: ["wiki/general/concepts/a.md"]
    }), "utf8");

    const rel = await buildRelations(root);
    expect(rel.pages["wiki/general/concepts/a.md"].backlinks).toContain("wiki/general/concepts/b.md");
    expect(rel.pages["wiki/general/concepts/a.md"].backlinks).toContain("wiki/general/concepts/a.md");
    expect(rel.pages["wiki/general/concepts/b.md"].backlinks).toEqual(["wiki/general/concepts/a.md"]);
  });
});
