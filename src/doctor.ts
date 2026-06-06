import { access, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { readConfig, type LlmWikiConfig } from "./config.js";
import { loadIndex, isIndexStale } from "./search.js";

const execFileAsync = promisify(execFile);

export type DoctorStatus = "ok" | "warning" | "error";

export interface DoctorCheck {
  id: string;
  status: DoctorStatus;
  message: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function isWritableDirectory(path: string): Promise<boolean> {
  try {
    await mkdir(path, { recursive: true });
    const probe = join(path, ".llm-wiki-write-test");
    await writeFile(probe, "", "utf8");
    await rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

async function commandExists(command: string): Promise<boolean> {
  const binary = command.trim().split(/\s+/)[0];
  if (!binary) return false;
  try {
    await execFileAsync("sh", ["-c", `command -v -- "$1"`, "sh", binary]);
    return true;
  } catch {
    return false;
  }
}

async function readValidConfig(root: string, checks: DoctorCheck[]): Promise<LlmWikiConfig> {
  const configPath = join(root, ".llm-wiki/config.json");
  if (!(await exists(configPath))) {
    checks.push({
      id: "config.valid",
      status: "warning",
      message: "Missing .llm-wiki/config.json"
    });
    return {};
  }

  try {
    const config = await readConfig(root);
    checks.push({
      id: "config.valid",
      status: "ok",
      message: ".llm-wiki/config.json is valid JSON"
    });
    return config;
  } catch (error) {
    checks.push({
      id: "config.valid",
      status: "error",
      message: error instanceof Error ? `Invalid .llm-wiki/config.json: ${error.message}` : "Invalid .llm-wiki/config.json"
    });
    return {};
  }
}

export async function doctorVault(root: string): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];

  checks.push(await exists(join(root, ".git"))
    ? { id: "git.repository", status: "ok", message: "Git repository found" }
    : { id: "git.repository", status: "error", message: "Missing .git directory" });

  const config = await readValidConfig(root, checks);
  const requiredDirectories = ["raw", "wiki", ".llm-wiki"];
  const missingDirectories: string[] = [];
  for (const directory of requiredDirectories) {
    try {
      const info = await stat(join(root, directory));
      if (!info.isDirectory()) missingDirectories.push(directory);
    } catch {
      missingDirectories.push(directory);
    }
  }
  checks.push(missingDirectories.length === 0
    ? { id: "vault.structure", status: "ok", message: "Required vault directories exist" }
    : { id: "vault.structure", status: "error", message: `Missing required directories: ${missingDirectories.join(", ")}` });

  if (config.agent?.command) {
    checks.push(await commandExists(config.agent.command)
      ? { id: "agent.command", status: "ok", message: `Agent command is available: ${config.agent.command}` }
      : { id: "agent.command", status: "warning", message: `Agent command was not found on PATH: ${config.agent.command}` });
  } else {
    checks.push({ id: "agent.command", status: "warning", message: "No agent command configured" });
  }

  if (config.publish?.out) {
    const outPath = join(root, config.publish.out);
    checks.push(await isWritableDirectory(outPath)
      ? { id: "publish.out", status: "ok", message: `Publish output is writable: ${config.publish.out}` }
      : { id: "publish.out", status: "error", message: `Publish output is not writable: ${config.publish.out}` });
  } else {
    checks.push({ id: "publish.out", status: "warning", message: "No publish.out configured" });
  }

  const index = await loadIndex(root);
  if (!index) {
    checks.push({ id: "search.index", status: "warning", message: "Search index has not been built" });
  } else if (await isIndexStale(root, index)) {
    checks.push({ id: "search.index", status: "warning", message: "Search index is stale" });
  } else {
    checks.push({ id: "search.index", status: "ok", message: "Search index is fresh" });
  }

  return {
    ok: checks.every((check) => check.status !== "error"),
    checks
  };
}

export function formatDoctorReport(report: DoctorReport): string {
  const rows = report.checks
    .map((check) => `- ${check.status.toUpperCase()} \`${check.id}\`: ${check.message}`)
    .join("\n");
  const errors = report.checks.filter((check) => check.status === "error").length;
  const warnings = report.checks.filter((check) => check.status === "warning").length;

  return `# Wiki Doctor Report

${rows}

## Summary
- Errors: ${errors}
- Warnings: ${warnings}
`;
}
