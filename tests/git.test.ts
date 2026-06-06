import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { getChangedFiles } from "../src/git.js";

const execFileAsync = promisify(execFile);

async function makeRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "llm-wiki-git-"));
  await execFileAsync("git", ["init"], { cwd: root });
  await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  await execFileAsync("git", ["config", "user.name", "Test User"], { cwd: root });
  await execFileAsync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
  return root;
}

describe("git helpers", () => {
  it("returns modified and untracked files", async () => {
    const root = await makeRepo();
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/rag.md"), "old", "utf8");
    await execFileAsync("git", ["add", "."], { cwd: root });
    await execFileAsync("git", ["commit", "-m", "initial"], { cwd: root });
    await writeFile(join(root, "wiki/general/concepts/rag.md"), "new", "utf8");
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/new.md"), "raw", "utf8");

    const changed = await getChangedFiles(root);

    expect(changed).toEqual([
      "raw/general/articles/new.md",
      "wiki/general/concepts/rag.md"
    ]);
  });

  it("decodes quoted non-ascii paths from git status", async () => {
    const root = await makeRepo();
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/Infra 八股.md"), "raw", "utf8");

    const changed = await getChangedFiles(root);

    expect(changed).toEqual(["raw/general/articles/Infra 八股.md"]);
  });

  it("does not return deleted files as ingest candidates", async () => {
    const root = await makeRepo();
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/old.md"), "raw", "utf8");
    await execFileAsync("git", ["add", "."], { cwd: root });
    await execFileAsync("git", ["commit", "-m", "initial"], { cwd: root });
    await execFileAsync("git", ["rm", "raw/general/articles/old.md"], { cwd: root });

    const changed = await getChangedFiles(root);

    expect(changed).toEqual([]);
  });
});
