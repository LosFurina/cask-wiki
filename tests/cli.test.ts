import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { runCli, shouldRunMain } from "../src/cli.js";
import { readIngestState, getFailedTargets } from "../src/ingest-state.js";
import type { AgentRunner } from "../src/agent.js";
import { createBufferedProgressReporter } from "../src/progress.js";

const execFileAsync = promisify(execFile);

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe("runCli", () => {
  it("runs main when invoked through an npm link symlink", () => {
    const modulePath = "/repo/dist/src/cli.js";
    const binPath = "/node/bin/cask";
    const realpath = (path: string) => path === binPath ? modulePath : path;

    expect(shouldRunMain(modulePath, binPath, realpath)).toBe(true);
  });

  it("runs init", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));

    const result = await runCli(["init", root]);

    expect(result.exitCode).toBe(0);
    expect(await exists(join(root, "wiki/index.md"))).toBe(true);
  });

  it("emits init progress when a reporter is provided", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const progress = createBufferedProgressReporter();

    const result = await runCli(["init"], { cwd: root, progress });

    expect(result.exitCode).toBe(0);
    expect(progress.lines).toContain("Initializing vault");
    expect(progress.lines).toContain("Writing scaffold files");
  });

  it("defaults init to the current working directory and initializes git-backed config", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));

    const result = await runCli(["init"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(await exists(join(root, "wiki/index.md"))).toBe(true);
    expect(await exists(join(root, ".git"))).toBe(true);
    expect(await exists(join(root, ".cask/config.json"))).toBe(true);
  });

  it("refuses default init in an existing code project", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "app" }), "utf8");
    await mkdir(join(root, "src"), { recursive: true });

    const result = await runCli(["init"], { cwd: root });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Refusing to initialize a vault in an existing project directory");
    expect(result.stderr).toContain("cask init ./my-wiki");
    expect(await exists(join(root, "wiki/index.md"))).toBe(false);
  });

  it("defaults lint to changed mode when the git worktree is dirty", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await execFileAsync("git", ["config", "user.name", "Test User"], { cwd: root });
    await execFileAsync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/broken.md"), `---
title: "Broken"
---
`, "utf8");
    await execFileAsync("git", ["add", "."], { cwd: root });
    await execFileAsync("git", ["commit", "-m", "initial"], { cwd: root });
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");

    const result = await runCli(["lint"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("raw.uningested");
    expect(result.stdout).not.toContain("schema.invalid");
  });

  it("defaults ingest to changed raw files from git", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");

    const result = await runCli(["ingest"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("raw/general/articles/new.md");
    expect(result.stdout).toContain("Treat raw/ as read-only");
  });

  it("defaults ingest supports non-general raw domains", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await mkdir(join(root, "raw/ai/articles"), { recursive: true });
    await writeFile(join(root, "raw/ai/articles/model.md"), "# Model raw", "utf8");

    const result = await runCli(["ingest"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("raw/ai/articles/model.md");
    expect(result.stdout).toContain("Detected domain: ai");
    expect(await exists(join(root, "wiki/ai/sources"))).toBe(true);
  });

  it("executes configured agent and runs lint after ingest", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");
    const calls: Array<{ command: string; prompt: string; cwd: string }> = [];
    const runner: AgentRunner = {
      run: async (input) => {
        calls.push(input);
        return { exitCode: 0, stdout: "agent ok", stderr: "" };
      }
    };

    const result = await runCli(["ingest"], { cwd: root, agentRunner: runner });

    expect(result.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe("codex");
    expect(calls[0].prompt).toContain("raw/general/articles/new.md");
    expect(result.stdout).toContain("agent ok");
    expect(result.stdout).toContain("Lint warnings");
  });

  it("emits ingest progress while running the agent", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const progress = createBufferedProgressReporter();
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");
    const runner: AgentRunner = {
      run: async () => ({ exitCode: 0, stdout: "agent ok", stderr: "" })
    };

    const result = await runCli(["ingest"], { cwd: root, agentRunner: runner, progress });

    expect(result.exitCode).toBe(0);
    expect(progress.lines).toContain("Discovering ingest targets");
    expect(progress.lines).toContain("Preparing ingest tasks");
    expect(progress.lines).toContain("Running agent: codex");
    expect(progress.lines).toContain("Running changed-scope lint");
    expect(progress.lines).toContain("Writing ingest audit run");
  });

  it("writes an ingest audit run record", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");
    const runner: AgentRunner = {
      run: async () => ({ exitCode: 0, stdout: "agent ok", stderr: "agent note" })
    };

    const result = await runCli(["ingest"], { cwd: root, agentRunner: runner });
    const runDirs = await readdir(join(root, ".cask/runs"));
    const runDir = join(root, ".cask/runs", runDirs[0]);
    const run = JSON.parse(await readFile(join(runDir, "run.json"), "utf8")) as {
      rawTargets: string[];
      mode: string;
      lint: { warnings: number; errors: number };
    };

    expect(result.exitCode).toBe(0);
    expect(run.rawTargets).toEqual(["raw/general/articles/new.md"]);
    expect(run.mode).toBe("executed");
    expect(run.lint.warnings).toBeGreaterThanOrEqual(0);
    expect(await readFile(join(runDir, "prompt.md"), "utf8")).toContain("raw/general/articles/new.md");
    expect(await readFile(join(runDir, "stdout.txt"), "utf8")).toContain("agent ok");
    expect(await readFile(join(runDir, "stderr.txt"), "utf8")).toContain("agent note");
  });

  it("commits successful ingest changes so changed detection has a clean baseline", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await execFileAsync("git", ["config", "user.name", "Test User"], { cwd: root });
    await execFileAsync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");
    const runner: AgentRunner = {
      run: async () => {
        await mkdir(join(root, "wiki/general/sources"), { recursive: true });
        await writeFile(join(root, "wiki/general/sources/new.md"), `---
type: source
domain: [general]
title: "New"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/new.md
source_count: 1
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# New
`, "utf8");
        return { exitCode: 0, stdout: "agent ok", stderr: "" };
      }
    };

    const result = await runCli(["ingest"], { cwd: root, agentRunner: runner });
    const { stdout: status } = await execFileAsync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root });
    const { stdout: log } = await execFileAsync("git", ["log", "--oneline", "-1"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(status).toBe("");
    expect(log).toContain("ingest:");
    expect(result.stdout).toContain("Committed ingest changes");
  });

  it("does not auto-commit files outside the vault-managed paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await execFileAsync("git", ["config", "user.name", "Test User"], { cwd: root });
    await execFileAsync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");
    await writeFile(join(root, "scratch.txt"), "do not commit", "utf8");
    const runner: AgentRunner = {
      run: async () => {
        await mkdir(join(root, "wiki/general/sources"), { recursive: true });
        await writeFile(join(root, "wiki/general/sources/new.md"), `---
type: source
domain: [general]
title: "New"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/new.md
source_count: 1
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# New
`, "utf8");
        return { exitCode: 0, stdout: "agent ok", stderr: "" };
      }
    };

    const result = await runCli(["ingest"], { cwd: root, agentRunner: runner });
    const { stdout: status } = await execFileAsync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(status.trim()).toBe("?? scratch.txt");
  });

  it("fails ingest when the configured agent exits unsuccessfully", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");
    const runner: AgentRunner = {
      run: async () => ({ exitCode: 2, stdout: "", stderr: "stdin is not a terminal" })
    };

    const result = await runCli(["ingest"], { cwd: root, agentRunner: runner });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).not.toContain("Lint warnings");
    expect(result.stderr).toContain("Agent command failed with exit code 2");
    expect(result.stderr).toContain("stdin is not a terminal");
  });

  it("explains dry-run ingest when no agent command is configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");

    const result = await runCli(["ingest"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No agent command configured");
    expect(result.stdout).toContain("\"agent\": { \"command\": \"codex\" }");
    expect(result.stdout).toContain("raw/general/articles/new.md");
  });

  it("returns a friendly ingest error for missing explicit raw files", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const progress = createBufferedProgressReporter();
    await runCli(["init"], { cwd: root });

    const result = await runCli(["ingest", "raw/general/articles/missing.md"], { cwd: root, progress });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Raw file not found: raw/general/articles/missing.md");
    expect(progress.lines).toContain("Preparing ingest tasks");
  });

  it("queries wiki pages by local text search", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/background-command-execution.md"), `---
title: "Background command execution"
---
# Background command execution

tmux and nohup can keep commands running after a terminal disconnects.
`, "utf8");
    await writeFile(join(root, "wiki/general/concepts/unrelated.md"), `---
title: "Unrelated"
---
# Unrelated

This page discusses something else.
`, "utf8");

    const result = await runCli(["query", "nohup"], { cwd: root });
    const matches = JSON.parse(result.stdout) as Array<{ path: string; title: string; snippet: string; score: number }>;

    expect(result.exitCode).toBe(0);
    expect(matches).toHaveLength(1);
    expect(matches[0].path).toBe("wiki/general/concepts/background-command-execution.md");
    expect(matches[0].title).toBe("Background command execution");
    expect(matches[0].snippet).toBe("tmux and nohup can keep commands running after a terminal disconnects.");
    expect(matches[0].score).toBeGreaterThan(0);
  });

  it("uses body text rather than frontmatter for query snippets", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await mkdir(join(root, "wiki/general/entities"), { recursive: true });
    await writeFile(join(root, "wiki/general/entities/nohup.md"), `---
title: "nohup"
related:
  - wiki/general/concepts/background-command-execution.md
---
# nohup

nohup keeps a command running after hangup.
`, "utf8");

    const result = await runCli(["query", "nohup"], { cwd: root });
    const matches = JSON.parse(result.stdout) as Array<{ snippet: string }>;

    expect(result.exitCode).toBe(0);
    expect(matches[0].snippet).toBe("# nohup");
  });

  it("queries from a vault subdirectory by passing the vault root", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/background-command-execution.md"), `---
title: "Background command execution"
---
# Background command execution

Run commands in the background with tmux or nohup.
`, "utf8");

    const result = await runCli(["query", root, "nohup"], { cwd: join(root, "wiki") });
    const matches = JSON.parse(result.stdout) as Array<{ path: string }>;

    expect(result.exitCode).toBe(0);
    expect(matches[0].path).toBe("wiki/general/concepts/background-command-execution.md");
  });

  it("explains query usage when no search text is provided", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });

    const result = await runCli(["query"], { cwd: root });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Usage: cask query <text>");
  });

  it("defaults publish output from vault config", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const out = await mkdtemp(join(tmpdir(), "cask-cli-out-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      vault: ".",
      domain: "general",
      agent: {},
      publish: { out }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/rag.md"), "# Raw", "utf8");
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/rag.md"), `---
type: concept
domain: [general]
title: "RAG"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/rag.md
source_count: 1
related: []
tags: [retrieval]
status: active
confidence: medium
published: true
visibility: public
---
# RAG
`, "utf8");

    const result = await runCli(["publish"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(await readFile(join(out, "wiki/rag.md"), "utf8")).toContain("# RAG");
  });

  it("supports publish dry-run from the CLI", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const out = await mkdtemp(join(tmpdir(), "cask-cli-out-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      publish: { out }
    }), "utf8");
    await writeFile(join(root, "raw/general/articles/rag.md"), "# Raw", "utf8");
    await writeFile(join(root, "wiki/general/concepts/rag.md"), `---
type: concept
domain: [general]
title: "RAG"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/rag.md
source_count: 1
related: []
tags: [retrieval]
status: active
confidence: medium
published: true
visibility: public
---
# RAG
`, "utf8");

    const result = await runCli(["publish", "--dry-run"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Would publish");
    expect(result.stdout).toContain("wiki/rag.md");
    expect(await exists(join(out, "wiki/rag.md"))).toBe(false);
  });

  it("emits publish progress", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const out = await mkdtemp(join(tmpdir(), "cask-cli-out-"));
    const progress = createBufferedProgressReporter();
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ publish: { out } }), "utf8");

    const result = await runCli(["publish"], { cwd: root, progress });

    expect(result.exitCode).toBe(0);
    expect(progress.lines).toContain("Reading publish config");
    expect(progress.lines).toContain("Scanning publishable wiki pages");
    expect(progress.lines).toContain("Writing Astro content");
  });

  it("explains missing publish output config", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });

    const result = await runCli(["publish"], { cwd: root });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Missing publish.out");
  });

  it("runs doctor as JSON", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init"], { cwd: root });

    const result = await runCli(["doctor", "--json"], { cwd: root });
    const report = JSON.parse(result.stdout) as { ok: boolean; checks: Array<{ id: string }> };

    expect(result.exitCode).toBe(0);
    expect(report.ok).toBe(true);
    expect(report.checks.map((check) => check.id)).toContain("git.repository");
  });

  it("emits full lint progress", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const progress = createBufferedProgressReporter();
    await runCli(["init"], { cwd: root });

    const result = await runCli(["lint", "--full"], { cwd: root, progress });

    expect(result.exitCode).toBe(0);
    expect(progress.lines).toContain("Running full lint");
    expect(progress.lines).toContain("Formatting lint report");
  });

  it("emits doctor progress", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const progress = createBufferedProgressReporter();
    await runCli(["init"], { cwd: root });

    const result = await runCli(["doctor"], { cwd: root, progress });

    expect(result.exitCode).toBe(0);
    expect(progress.lines).toContain("Running doctor checks");
    expect(progress.lines).toContain("Formatting doctor report");
  });

  it("suppresses progress with --quiet", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    const progress = createBufferedProgressReporter();

    const result = await runCli(["init", "--quiet"], { cwd: root, progress });

    expect(result.exitCode).toBe(0);
    expect(progress.lines).toEqual([]);
  });

  it("reindex rebuilds the search index after manual wiki edits", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init", root]);

    await writeFile(
      join(root, "wiki/general/concepts/manual-page.md"),
      `---
type: concept
domain: [general]
title: "Manual Page"
created: 2026-06-13
updated: 2026-06-13
sources:
  - raw/general/articles/manual.md
source_count: 1
related: []
tags: [general]
status: stub
confidence: low
published: true
visibility: public
---

# Manual Page

Body content for indexing.
`,
      "utf8"
    );

    const result = await runCli(["reindex", root]);

    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.totalDocs).toBeGreaterThan(0);
    expect(typeof output.builtAt).toBe("number");
    expect(await exists(join(root, ".cask/search-index.json"))).toBe(true);
  });

  it("reindex emits progress when reporter is provided", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init", root]);
    const progress = createBufferedProgressReporter();

    const result = await runCli(["reindex", root], { progress });

    expect(result.exitCode).toBe(0);
    expect(progress.lines).toContain("Rebuilding search index");
    expect(progress.lines.some((line) => line.startsWith("Index rebuilt:"))).toBe(true);
  });

  it("reindex defaults to current working directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-"));
    await runCli(["init", root]);

    const result = await runCli(["reindex"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(await exists(join(root, ".cask/search-index.json"))).toBe(true);
  });
});

describe("cask ingest --retry", () => {
  it("retries only failed targets and ignores new git-changed raw files", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-retry-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    // 两个 raw 文件
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "raw/general/articles/b.md"), "# b", "utf8");

    // 首次 ingest：agent 全部失败
    const failRunner: AgentRunner = {
      run: async () => ({ exitCode: 1, stdout: "", stderr: "agent failed" })
    };
    await runCli(["ingest"], { cwd: root, agentRunner: failRunner });
    const state1 = await readIngestState(root);
    expect(state1.items["raw/general/articles/a.md"].status).toBe("failed");
    expect(state1.items["raw/general/articles/b.md"].status).toBe("failed");

    // 再加一个新 raw（不应被 --retry 处理）
    await writeFile(join(root, "raw/general/articles/c.md"), "# c", "utf8");

    // --retry：记录调用，验证只处理 a/b 不处理 c
    const calls: string[] = [];
    const okRunner: AgentRunner = {
      run: async (input) => {
        calls.push(input.prompt);
        return { exitCode: 0, stdout: "ok", stderr: "" };
      }
    };
    const result = await runCli(["ingest", "--retry"], { cwd: root, agentRunner: okRunner });

    expect(result.exitCode).toBe(0);
    expect(calls).toHaveLength(2);  // 只重试 a、b，不含 c
    expect(calls.some((p) => p.includes("raw/general/articles/a.md"))).toBe(true);
    expect(calls.some((p) => p.includes("raw/general/articles/b.md"))).toBe(true);
    expect(calls.some((p) => p.includes("raw/general/articles/c.md"))).toBe(false);
    // 重试成功后状态变 done
    const state2 = await readIngestState(root);
    expect(state2.items["raw/general/articles/a.md"].status).toBe("done");
    expect(state2.items["raw/general/articles/b.md"].status).toBe("done");
  });

  it("marks deletion cleanup as failed when agent fails, so it is retriable", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-retry-del-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    // create + commit a raw file so it has history, then delete it
    await writeFile(join(root, "raw/general/articles/old.md"), "# old", "utf8");
    // first ingest with a runner that writes a wiki page so the raw is "ingested" and committed
    const okRunner: AgentRunner = {
      run: async () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    };
    await runCli(["ingest"], { cwd: root, agentRunner: okRunner });
    // now delete the raw file so getDeletedRawFiles picks it up
    await rm(join(root, "raw/general/articles/old.md"));
    // run ingest with a failing runner for the deletion cleanup
    const failRunner: AgentRunner = {
      run: async () => ({ exitCode: 1, stdout: "", stderr: "cleanup failed" })
    };
    await runCli(["ingest"], { cwd: root, agentRunner: failRunner });
    const state = await readIngestState(root);
    expect(state.items["raw/general/articles/old.md"].status).toBe("failed");
    // and it should be retriable
    const failed = await getFailedTargets(root);
    expect(failed).toContain("raw/general/articles/old.md");
  });

  it("--retry with no failed targets is a no-op", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-retry-empty-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    const result = await runCli(["ingest", "--retry"], {
      cwd: root,
      agentRunner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) }
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No changed raw markdown files to ingest.");
  });
});
