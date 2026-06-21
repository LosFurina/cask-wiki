import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

function page(title: string, opts: { related?: string[]; domain?: string[]; path: string }): string {
  return `---
type: concept
domain: [${(opts.domain ?? ["general"]).join(", ")}]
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

describe("cask graph", () => {
  it("outputs mermaid by default", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");
    const result = await runCli(["graph"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("graph LR");
    expect(result.stdout).toContain("tmux");
    expect(result.stdout).toContain("terminal");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-json-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");
    const result = await runCli(["graph", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.nodes.length).toBe(2);
    expect(parsed.edges).toContainEqual({ from: "wiki/general/concepts/tmux.md", to: "wiki/general/concepts/terminal.md" });
    expect(parsed.builtAt).toBeGreaterThan(0);
  });

  it("errors when --domain has no value", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-nodom-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    const result = await runCli(["graph", "--domain"], { cwd: root });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--domain requires a value");
  });

  it("works with explicit vault path positional", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-pos-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/alpha.md"), page("alpha", {
      path: "wiki/general/concepts/alpha.md"
    }), "utf8");
    // No cwd option — pass root as a positional arg instead
    const result = await runCli(["graph", root, "--json"], {});
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.nodes.length).toBe(1);
  });

  it("filters by --domain", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-dom-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "wiki/work/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("a", {
      path: "wiki/general/concepts/a.md", domain: ["general"]
    }), "utf8");
    await writeFile(join(root, "wiki/work/concepts/b.md"), page("b", {
      path: "wiki/work/concepts/b.md", domain: ["work"]
    }), "utf8");
    const result = await runCli(["graph", "--domain", "work", "--json"], { cwd: root });
    const parsed = JSON.parse(result.stdout);
    expect(parsed.nodes.length).toBe(1);
    expect(parsed.nodes[0].path).toBe("wiki/work/concepts/b.md");
  });
});
