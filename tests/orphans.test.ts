import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

function page(title: string, opts: { related?: string[]; path: string }): string {
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources: []
source_count: 0
related: [${(opts.related ?? []).map((r) => `"${r}"`).join(", ")}]
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
`;
}

describe("cask orphans", () => {
  it("lists pages with no backlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-orph-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    // tmux points to terminal -> terminal has a backlink, tmux is orphan
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");
    const result = await runCli(["orphans"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
    expect(result.stdout).not.toContain("wiki/general/concepts/terminal.md");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-orph-json-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/lonely.md"), page("lonely", {
      path: "wiki/general/concepts/lonely.md"
    }), "utf8");
    const result = await runCli(["orphans", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed).toContain("wiki/general/concepts/lonely.md");
  });

  it("works with explicit vault path positional", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-orph-pos-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/solo.md"), page("solo", {
      path: "wiki/general/concepts/solo.md"
    }), "utf8");
    // No cwd option — pass root as a positional arg instead
    const result = await runCli(["orphans", root], {});
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("wiki/general/concepts/solo.md");
  });

  it("says no orphans when all have backlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-orph-empty-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("a", {
      path: "wiki/general/concepts/a.md", related: ["wiki/general/concepts/b.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page("b", {
      path: "wiki/general/concepts/b.md", related: ["wiki/general/concepts/a.md"]
    }), "utf8");
    const result = await runCli(["orphans"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No orphan pages");
  });
});
