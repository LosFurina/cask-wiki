#!/usr/bin/env node
import { initVault } from "./init.js";
import { lintVault } from "./lint.js";
import { publishVault } from "./publish.js";
import { discoverRawIngestTargets, runIngestTask } from "./agent.js";
import { getChangedFiles } from "./git.js";
import { readConfig } from "./config.js";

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
    const outFlagIndex = rest.indexOf("--out");
    const explicitOut = outFlagIndex >= 0 ? rest[outFlagIndex + 1] : undefined;
    const root = rest[0] && rest[0] !== "--out" ? rest[0] : cwd;
    const config = await readConfig(root);
    const out = explicitOut ?? config.publish?.out;
    if (!out) {
      return { exitCode: 1, stdout: "", stderr: "Missing publish.out in .llm-wiki/config.json" };
    }
    await publishVault(root, out);
    return { exitCode: 0, stdout: `Published vault to ${out}\n`, stderr: "" };
  }

  if (command === "ingest") {
    const [first, second] = rest;
    const root = second ? first : cwd;
    const explicitRawPath = second ?? first;
    const rawTargets = explicitRawPath
      ? [explicitRawPath]
      : discoverRawIngestTargets(await getChangedFiles(root));
    if (rawTargets.length === 0) {
      return { exitCode: 0, stdout: "No changed raw markdown files to ingest.\n", stderr: "" };
    }
    const results = await Promise.all(rawTargets.map((rawPath) => runIngestTask(root, rawPath)));
    return { exitCode: 0, stdout: results.map((result) => result.prompt).join("\n---\n"), stderr: "" };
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
