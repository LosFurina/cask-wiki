import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { ensureDomainStructure, initVault } from "../src/init.js";

const execFileAsync = promisify(execFile);

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe("initVault", () => {
  it("creates a default general-domain vault structure", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-init-"));

    await initVault(root);

    const expectedPaths = [
      "raw/general/articles",
      "raw/general/papers",
      "raw/general/transcripts",
      "raw/general/data",
      "raw/general/assets",
      "wiki/general/sources",
      "wiki/general/concepts",
      "wiki/general/entities",
      "wiki/general/comparisons",
      "wiki/general/maps",
      "wiki/maps",
      "schema",
      "templates",
      ".llm-wiki",
      "AGENT.md",
      "AGENT-schema.md",
      "AGENT-workflows.md",
      "AGENT-writing.md",
      "wiki/index.md",
      "wiki/log.md",
      "wiki/hot.md"
    ];

    for (const relativePath of expectedPaths) {
      expect(await exists(join(root, relativePath)), relativePath).toBe(true);
    }
  });

  it("does not overwrite existing files", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-init-"));
    const agentPath = join(root, "AGENT.md");
    await writeFile(agentPath, "custom rules", "utf8");

    await initVault(root);

    await expect(readFile(agentPath, "utf8")).resolves.toBe("custom rules");
  });

  it("creates a vault gitignore for local noise files", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-init-"));

    await initVault(root);

    const { stdout } = await execFileAsync("git", [
      "check-ignore",
      ".DS_Store",
      "raw/general/.DS_Store",
      ".obsidian/workspace.json",
      "clip",
      "cache/tmp.json",
      ".cache/tmp.json"
    ], { cwd: root });

    expect(stdout.trim().split("\n")).toEqual([
      ".DS_Store",
      "raw/general/.DS_Store",
      ".obsidian/workspace.json",
      "clip",
      "cache/tmp.json",
      ".cache/tmp.json"
    ]);
  });

  it("creates raw and wiki directories for an additional domain", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-init-"));

    await ensureDomainStructure(root, "ai");

    const expectedPaths = [
      "raw/ai/articles",
      "raw/ai/papers",
      "raw/ai/transcripts",
      "raw/ai/data",
      "raw/ai/assets",
      "wiki/ai/sources",
      "wiki/ai/concepts",
      "wiki/ai/entities",
      "wiki/ai/comparisons",
      "wiki/ai/maps"
    ];

    for (const relativePath of expectedPaths) {
      expect(await exists(join(root, relativePath)), relativePath).toBe(true);
    }
  });
});
