import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli, type CliOptions } from "../src/cli.js";
import type { AgentRunner, AgentRunOutput } from "../src/agent.js";
import { ensureGitRepository } from "../src/git.js";

function page(title: string, body: string, sources: string[]): string {
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources:
${sources.map((s) => `  - ${s}`).join("\n")}
source_count: ${sources.length}
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
${body}
`;
}

const echoRunner: AgentRunner = {
  async run(): Promise<AgentRunOutput> {
    return { exitCode: 0, stdout: "tmux is a multiplexer [wiki/general/concepts/tmux.md]", stderr: "" };
  }
};

describe("cask ask", () => {
  it("dry-run prints prompt when no agent configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-dry-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const result = await runCli(["ask", "tmux"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No agent command configured");
    expect(result.stdout).toContain("tmux");
  });

  it("executes agent and prints answer with citations", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-run-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ agent: { command: "echo-agent" } }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const opts: CliOptions = { cwd: root, agentRunner: echoRunner };
    const result = await runCli(["ask", "tmux"], opts);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("multiplexer");
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
  });

  it("missing query returns exitCode 1 with usage message", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-noquery-"));
    const result = await runCli(["ask"], { cwd: root });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Usage");
  });

  it("agent failure without --save propagates non-zero exit code", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-fail-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ agent: { command: "echo-agent" } }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const failRunner: AgentRunner = {
      async run(): Promise<AgentRunOutput> {
        return { exitCode: 1, stdout: "partial output", stderr: "agent error" };
      }
    };
    const opts: CliOptions = { cwd: root, agentRunner: failRunner };
    const result = await runCli(["ask", "tmux"], opts);
    expect(result.exitCode).toBe(1);
  });

  it("--save writes a comparison page and commits", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-save-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ agent: { command: "echo-agent" } }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", ["raw/general/articles/a.md"]), "utf8");
    await ensureGitRepository(root);
    const opts: CliOptions = { cwd: root, agentRunner: echoRunner };
    const result = await runCli(["ask", "tmux vs nohup", "--save"], opts);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Committed");
    // comparison page created
    const dir = join(root, "wiki", "general", "comparisons");
    const { readdir } = await import("node:fs/promises");
    const files = await readdir(dir);
    expect(files.length).toBe(1);
    const content = await readFile(join(dir, files[0]), "utf8");
    expect(content).toContain("type: comparison");
    expect(content).toContain("tags:");
    expect(content).toContain("ask-generated");
    expect(content).toContain("multiplexer");
  });
});
