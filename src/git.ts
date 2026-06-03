import { access } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";

const execFileAsync = promisify(execFile);

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function isGitRepository(root: string): Promise<boolean> {
  return exists(join(root, ".git"));
}

export async function ensureGitRepository(root: string): Promise<void> {
  if (await isGitRepository(root)) {
    return;
  }
  await execFileAsync("git", ["init"], { cwd: root });
}

export async function getChangedFiles(root: string): Promise<string[]> {
  const { stdout } = await execFileAsync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root });
  return stdout
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => line.slice(3).replace(/^"|"$/g, ""))
    .sort();
}
