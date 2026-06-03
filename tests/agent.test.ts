import { mkdir, stat, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverRawIngestTargets, domainFromRawPath, prepareIngestTask, resolveAgentInvocation, runIngestTask, type AgentRunner } from "../src/agent.js";

async function makeVault(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "llm-wiki-agent-"));
  await mkdir(join(root, "raw/general/articles"), { recursive: true });
  await mkdir(join(root, ".llm-wiki"), { recursive: true });
  await writeFile(join(root, "AGENT.md"), "# Agent Rules", "utf8");
  await writeFile(join(root, "AGENT-workflows.md"), "# Workflows", "utf8");
  await writeFile(join(root, "raw/general/articles/rag.md"), "# RAG Raw", "utf8");
  return root;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe("agent ingest task boundary", () => {
  it("runs known interactive agents through non-interactive entrypoints", () => {
    expect(resolveAgentInvocation("codex")).toEqual({
      command: "codex",
      args: ["--ask-for-approval", "never", "--sandbox", "workspace-write", "exec", "-"],
      shell: false
    });
    expect(resolveAgentInvocation("claude")).toEqual({
      command: "claude",
      args: ["--print"],
      shell: false
    });
  });

  it("keeps custom agent commands as shell commands that read stdin", () => {
    expect(resolveAgentInvocation("custom-agent --flag")).toEqual({
      command: "custom-agent --flag",
      args: [],
      shell: true
    });
  });

  it("discovers changed raw markdown files as ingest targets", () => {
    const targets = discoverRawIngestTargets([
      "raw/general/articles/a.md",
      "raw/general/assets/image.png",
      "wiki/general/concepts/rag.md"
    ]);

    expect(targets).toEqual(["raw/general/articles/a.md"]);
  });

  it("treats raw files directly under raw as general domain", () => {
    expect(domainFromRawPath("raw/Run-in-background.md")).toBe("general");
    expect(domainFromRawPath("raw/general/Run-in-background.md")).toBe("general");
    expect(domainFromRawPath("raw/ai/articles/model.md")).toBe("ai");
  });

  it("prepares an ingest prompt for a raw file", async () => {
    const root = await makeVault();

    const task = await prepareIngestTask(root, "raw/general/articles/rag.md");

    expect(task.prompt).toContain("raw/general/articles/rag.md");
    expect(task.prompt).toContain("Treat raw/ as read-only");
    expect(task.prompt).toContain("Write updates only under wiki/");
    expect(task.prompt).toContain("Run llm-wiki lint after changes");
  });

  it("uses a generic agent workflow prompt based on the original ingest rules", async () => {
    const root = await makeVault();

    const task = await prepareIngestTask(root, "raw/general/articles/rag.md");

    expect(task.prompt).toContain("Read wiki/hot.md if it exists");
    expect(task.prompt).toContain("Read AGENT-writing.md if it exists");
    expect(task.prompt).toContain("Read the full raw document");
    expect(task.prompt).toContain("Create a source summary page under wiki/general/sources/");
    expect(task.prompt).toContain("Update or create entity pages under wiki/general/entities/");
    expect(task.prompt).toContain("Update or create concept pages under wiki/general/concepts/");
    expect(task.prompt).toContain("Cross-domain check");
    expect(task.prompt).toContain("> ⚠️ **Conflict**");
    expect(task.prompt).toContain("Update wiki/index.md");
    expect(task.prompt).toContain("Append to wiki/log.md");
    expect(task.prompt).toContain("Update wiki/hot.md");
    expect(task.prompt).not.toContain("WorkBuddy");
  });

  it("infers a non-general domain from the raw path and ensures wiki directories", async () => {
    const root = await makeVault();
    await mkdir(join(root, "raw/ai/articles"), { recursive: true });
    await writeFile(join(root, "raw/ai/articles/model.md"), "# Model Raw", "utf8");

    const task = await prepareIngestTask(root, "raw/ai/articles/model.md");

    expect(task.prompt).toContain("Detected domain: ai");
    expect(task.prompt).toContain("Write domain pages under wiki/ai/");
    expect(await exists(join(root, "wiki/ai/sources"))).toBe(true);
    expect(await exists(join(root, "wiki/ai/concepts"))).toBe(true);
  });

  it("rejects missing raw files", async () => {
    const root = await makeVault();

    await expect(prepareIngestTask(root, "raw/general/articles/missing.md")).rejects.toThrow("Raw file not found");
  });

  it("returns a dry-run prompt when no agent command is configured", async () => {
    const root = await makeVault();

    const result = await runIngestTask(root, "raw/general/articles/rag.md");

    expect(result.mode).toBe("dry-run");
    expect(result.prompt).toContain("raw/general/articles/rag.md");
  });

  it("passes configured command and prompt to the runner", async () => {
    const root = await makeVault();
    await writeFile(join(root, ".llm-wiki/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    const calls: Array<{ command: string; prompt: string; cwd: string }> = [];
    const runner: AgentRunner = {
      run: async (input) => {
        calls.push(input);
        return { exitCode: 0, stdout: "ok", stderr: "" };
      }
    };

    const result = await runIngestTask(root, "raw/general/articles/rag.md", runner);

    expect(result.mode).toBe("executed");
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe("codex");
    expect(calls[0].cwd).toBe(root);
    expect(calls[0].prompt).toContain("raw/general/articles/rag.md");
  });
});
