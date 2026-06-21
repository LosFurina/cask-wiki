import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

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

describe("cask links", () => {
  it("prints related, backlinks, sources for a page", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"],
      sources: ["raw/general/articles/a.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");

    const result = await runCli(["links", "wiki/general/concepts/tmux.md"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
    expect(result.stdout).toContain("wiki/general/concepts/terminal.md");
    expect(result.stdout).toContain("raw/general/articles/a.md");
  });

  it("accepts [[wikilink]] form", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-wl-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md"
    }), "utf8");
    const result = await runCli(["links", "[[wiki/general/concepts/tmux.md]]"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-json-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"],
      sources: ["raw/general/articles/a.md"]
    }), "utf8");
    const result = await runCli(["links", "wiki/general/concepts/tmux.md", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.related).toEqual(["wiki/general/concepts/terminal.md"]);
    expect(parsed.sources).toEqual(["raw/general/articles/a.md"]);
  });

  it("exits 1 when page not found", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-miss-"));
    const result = await runCli(["links", "wiki/general/concepts/missing.md"], { cwd: root });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("not found");
  });
});
