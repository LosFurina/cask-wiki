import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildAskPrompt, prepareAskTask, runAsk, saveAskComparison } from "../src/ask.js";
import type { AgentRunner, AgentRunOutput } from "../src/agent.js";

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

describe("buildAskPrompt", () => {
  it("includes the question and context with wiki paths", () => {
    const prompt = buildAskPrompt("tmux vs nohup", [
      { path: "wiki/general/concepts/tmux.md", title: "tmux", snippet: "terminal multiplexer", score: 1 },
      { path: "wiki/general/concepts/nohup.md", title: "nohup", snippet: "no hangup", score: 0.5 },
    ]);
    expect(prompt).toContain("tmux vs nohup");
    expect(prompt).toContain("wiki/general/concepts/tmux.md");
    expect(prompt).toContain("terminal multiplexer");
    expect(prompt.toLowerCase()).toContain("cite");
  });
});

describe("prepareAskTask", () => {
  it("returns top-k matches and a prompt", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-ask-prep-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer for shell", ["raw/general/articles/a.md"]), "utf8");
    const task = await prepareAskTask(root, "tmux");
    expect(task.matches.length).toBeGreaterThan(0);
    expect(task.matches[0].path).toBe("wiki/general/concepts/tmux.md");
    expect(task.prompt).toContain("tmux");
  });
});

describe("runAsk", () => {
  it("returns dry-run when no agent command configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-ask-dry-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const result = await runAsk(root, "tmux");
    expect(result.mode).toBe("dry-run");
    expect(result.prompt).toContain("tmux");
    expect(result.answer).toBe("");
  });

  it("executes agent and returns answer when configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-ask-run-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ agent: { command: "echo-agent" } }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const fakeRunner: AgentRunner = {
      async run(): Promise<AgentRunOutput> {
        return { exitCode: 0, stdout: "tmux is a multiplexer [wiki/general/concepts/tmux.md]", stderr: "" };
      }
    };
    const result = await runAsk(root, "tmux", fakeRunner);
    expect(result.mode).toBe("executed");
    expect(result.answer).toContain("multiplexer");
  });
});

describe("saveAskComparison", () => {
  it("writes a valid comparison page with correct frontmatter", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-ask-save-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(
      join(root, "wiki/general/concepts/tmux.md"),
      page("tmux", "terminal multiplexer", ["raw/general/articles/a.md"]),
      "utf8"
    );
    const matches = [
      { path: "wiki/general/concepts/tmux.md", title: "tmux", snippet: "terminal multiplexer", score: 1 },
    ];
    const { wikiPath } = await saveAskComparison(root, "tmux vs nohup", "tmux is better", matches);
    expect(wikiPath).toContain("comparisons");
    expect(wikiPath).toMatch(/\.md$/);
    const content = await readFile(join(root, wikiPath), "utf8");
    expect(content).toContain("type: comparison");
    expect(content).toContain("ask-generated");
    expect(content).toContain("tmux is better");
  });
});
