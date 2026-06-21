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
  const { stdout } = await execFileAsync("git", ["status", "--porcelain", "-z", "--untracked-files=all"], { cwd: root, encoding: "utf8" });
  return stdout
    .split("\0")
    .filter(Boolean)
    .flatMap((entry) => {
      const status = entry.slice(0, 2);
      if (status.includes("D")) {
        return [];
      }
      return [entry.slice(3)];
    })
    .sort();
}

export async function getDeletedRawFiles(root: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync("git", ["diff", "--diff-filter=D", "--name-only", "--", "raw/"], { cwd: root, encoding: "utf8" });
    return stdout.split("\n").filter(Boolean).filter((path) => path.endsWith(".md")).sort();
  } catch {
    return [];
  }
}

export async function commitVaultManagedChanges(root: string, message: string): Promise<boolean> {
  const managedPaths = [".cask", ".gitignore", "AGENT.md", "AGENT-workflows.md", "AGENT-schema.md", "AGENT-writing.md", "README.md", "schema", "raw", "wiki", "templates"];
  const existingManagedPaths = (await Promise.all(managedPaths.map(async (path) => await exists(join(root, path)) ? path : undefined)))
    .filter((path): path is string => Boolean(path));
  if (existingManagedPaths.length === 0) {
    return false;
  }
  await execFileAsync("git", ["add", ...existingManagedPaths], { cwd: root });
  const { stdout } = await execFileAsync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root });
  const stagedChanges = stdout
    .split("\n")
    .filter(Boolean)
    .some((line) => line[0] !== "?" && line[0] !== " ");
  if (!stagedChanges) {
    return false;
  }
  await execFileAsync("git", ["-c", "commit.gpgsign=false", "commit", "-m", message], { cwd: root });
  return true;
}

export interface PageCommit {
  hash: string;
  date: string;
  subject: string;
}

export async function getPageHistory(root: string, path: string, limit = 10): Promise<PageCommit[]> {
  try {
    const { stdout } = await execFileAsync("git", [
      "log", `-${limit}`, "--pretty=format:%H|%cI|%s", "--", path
    ], { cwd: root, encoding: "utf8" });
    return stdout.split("\n").filter(Boolean).map((line) => {
      const [hash, date, ...rest] = line.split("|");
      return { hash, date, subject: rest.join("|") };
    });
  } catch {
    return [];
  }
}
