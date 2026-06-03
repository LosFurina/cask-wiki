#!/usr/bin/env node
import { initVault } from "./init.js";
import { lintVault } from "./lint.js";
import { publishVault } from "./publish.js";
import { runIngestTask } from "./agent.js";
import { getChangedFiles } from "./git.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  cwd?: string;
}

export async function runCli(args: string[], options: CliOptions = {}): Promise<CliResult> {
  const [command, ...rest] = args;
  const cwd = options.cwd ?? process.cwd();

  if (command === "init") {
    const [root = cwd] = rest;
    await initVault(root);
    return { exitCode: 0, stdout: `Initialized vault at ${root}\n`, stderr: "" };
  }

  if (command === "lint") {
    const [first] = rest;
    const full = rest.includes("--full");
    const root = first && !first.startsWith("--") ? first : cwd;
    const changedFiles = full ? [] : await getChangedFiles(root);
    const diagnostics = !full && changedFiles.length > 0
      ? await lintVault(root, { mode: "changed", changedFiles })
      : await lintVault(root);
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
    return {
      exitCode: errors.length > 0 ? 1 : 0,
      stdout: `${JSON.stringify(diagnostics, null, 2)}\n`,
      stderr: ""
    };
  }

  if (command === "publish") {
    const [root, flag, out] = rest;
    if (!root || flag !== "--out" || !out) {
      return { exitCode: 1, stdout: "", stderr: "Usage: llm-wiki publish <vault> --out <dir>" };
    }
    await publishVault(root, out);
    return { exitCode: 0, stdout: `Published vault to ${out}\n`, stderr: "" };
  }

  if (command === "ingest") {
    const [root, rawPath] = rest;
    if (!root || !rawPath) {
      return { exitCode: 1, stdout: "", stderr: "Usage: llm-wiki ingest <vault> <raw-path>" };
    }
    const result = await runIngestTask(root, rawPath);
    return { exitCode: 0, stdout: result.prompt, stderr: "" };
  }

  return { exitCode: 1, stdout: "", stderr: "Usage: llm-wiki <init|lint|publish|ingest> ..." };
}

async function main(): Promise<void> {
  const result = await runCli(process.argv.slice(2));
  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(`${result.stderr}\n`);
  }
  process.exitCode = result.exitCode;
}

if (process.argv[1]?.endsWith("cli.js") || process.argv[1]?.endsWith("cli.ts")) {
  void main();
}
