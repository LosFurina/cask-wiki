import { mkdtemp, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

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
  it("runs init", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-cli-"));

    const result = await runCli(["init", root]);

    expect(result.exitCode).toBe(0);
    expect(await exists(join(root, "wiki/index.md"))).toBe(true);
  });

  it("defaults init to the current working directory and initializes git-backed config", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-cli-"));

    const result = await runCli(["init"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(await exists(join(root, "wiki/index.md"))).toBe(true);
    expect(await exists(join(root, ".git"))).toBe(true);
    expect(await exists(join(root, ".llm-wiki/config.json"))).toBe(true);
  });

  it("defaults lint to changed mode when the git worktree is dirty", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-cli-"));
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
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-cli-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, "raw/general/articles/new.md"), "# New raw", "utf8");

    const result = await runCli(["ingest"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("raw/general/articles/new.md");
    expect(result.stdout).toContain("Treat raw/ as read-only");
  });
});
