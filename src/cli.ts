#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initVault, interactivelyReadDomains } from "./init.js";
import { parseDomainsArg } from "./domains.js";
import type { DomainDef } from "./domains.js";
import { lintVault, formatLintReport } from "./lint.js";
import { publishVault } from "./publish.js";
import { discoverRawIngestTargets, runIngestTask, ShellAgentRunner, type AgentRunner } from "./agent.js";
import { commitVaultManagedChanges, getChangedFiles } from "./git.js";
import { readConfig } from "./config.js";
import { queryWiki } from "./query.js";
import { buildIndex, saveIndex } from "./search.js";
import { doctorVault, formatDoctorReport } from "./doctor.js";
import { saveIngestRun } from "./runs.js";
import { answerWiki } from "./answer.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  cwd?: string;
  agentRunner?: AgentRunner;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function looksLikeCodeProject(path: string): Promise<boolean> {
  const projectMarkers = ["package.json", "Cargo.toml", "pyproject.toml", "go.mod", "src", "tests"];
  const matches = await Promise.all(projectMarkers.map((marker) => exists(join(path, marker))));
  return matches.filter(Boolean).length >= 2;
}

export async function runCli(args: string[], options: CliOptions = {}): Promise<CliResult> {
  const [command, ...rest] = args;
  const cwd = options.cwd ?? process.cwd();

  if (!command || command === "--help" || command === "-h") {
    return {
      exitCode: 0,
      stdout: `Usage: llm-wiki <command> [options]

Commands:
  init [path] [--domains <list>]    Initialize a vault at the given path
                                        Creates directory structure, AGENT files,
                                        wiki management pages, dashboard, templates.
                                        Default: single-domain 'general'.
    --domains <list>                  Comma-separated domains, e.g. "tech:技术,work:工作"
                                        Without --domains, prompts interactively (TTY only)

  ingest [path] [file]               Prepare ingest task for changed raw files
                                        Detects git-changed raw/*.md files.
                                        Without agent config, prints prompt for manual use.
                                        With agent config, executes agent and auto-commits.

  lint [path] [--full] [--json]            Check vault integrity
                                        Changed-scope (default): checks only dirty files.
    --full                            Full vault check (all wiki pages, all raw files)
    --json                            Output JSON instead of Markdown report

  query [path] <text>                Search wiki pages by text
                                        Returns JSON with path, title, snippet, score.
    --answer                          Return a local extractive answer with citations

  publish [path] [--out <dir>]       Export public wiki pages to Astro
                                        Reads publish.out from .llm-wiki/config.json.
    --out <dir>                       Override output directory
    --dry-run                         Show files that would be written
    --clean                           Remove stale exported wiki markdown

  doctor [path] [--json]             Check vault environment and configuration

  --help, -h                         Show this help

Examples:
  llm-wiki init ./my-wiki
  llm-wiki init --domains "tech:技术学习,work:工作"
  llm-wiki ingest
  llm-wiki lint --full
  llm-wiki query nohup
  llm-wiki publish --out ../site/src/content
  llm-wiki doctor --json

Default workflow:
  llm-wiki init
  llm-wiki ingest
  llm-wiki lint
  llm-wiki publish
`,
      stderr: ""
    };
  }

  if (command === "init") {
    const [explicitRoot] = rest.filter((arg) => !arg.startsWith("--"));
    const domainsFlagIndex = rest.indexOf("--domains");
    const domainsArg = domainsFlagIndex >= 0 ? rest[domainsFlagIndex + 1] : undefined;
    const root = explicitRoot ?? cwd;
    if (!explicitRoot && await looksLikeCodeProject(root) && !(await exists(join(root, ".llm-wiki/config.json")))) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Refusing to initialize a vault in an existing project directory. Choose an explicit vault path, for example: llm-wiki init ./my-wiki"
      };
    }

    let domains: DomainDef[] | undefined;
    if (domainsArg) {
      domains = parseDomainsArg(domainsArg);
    } else if (process.stdout.isTTY && process.stdin.isTTY && !explicitRoot) {
      // Interactive mode when no path or --domains given and running in a terminal
      domains = await interactivelyReadDomains();
    }

    await initVault(root, domains);
    return { exitCode: 0, stdout: `Initialized vault at ${root}\n`, stderr: "" };
  }

  if (command === "lint") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const full = rest.includes("--full");
    const asJson = rest.includes("--json");
    const root = first && !first.startsWith("--") ? first : cwd;
    const changedFiles = full ? [] : await getChangedFiles(root);
    const diagnostics = !full && changedFiles.length > 0
      ? await lintVault(root, { mode: "changed", changedFiles })
      : await lintVault(root);
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");

    if (asJson) {
      return {
        exitCode: errors.length > 0 ? 1 : 0,
        stdout: `${JSON.stringify(diagnostics, null, 2)}\n`,
        stderr: ""
      };
    }

    const report = formatLintReport(diagnostics, []);
    return {
      exitCode: errors.length > 0 ? 1 : 0,
      stdout: report,
      stderr: ""
    };
  }

  if (command === "publish") {
    const outFlagIndex = rest.indexOf("--out");
    const explicitOut = outFlagIndex >= 0 ? rest[outFlagIndex + 1] : undefined;
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const root = first && first !== explicitOut ? first : cwd;
    const dryRun = rest.includes("--dry-run");
    const clean = rest.includes("--clean");
    const config = await readConfig(root);
    const out = explicitOut ?? config.publish?.out;
    if (!out) {
      return { exitCode: 1, stdout: "", stderr: "Missing publish.out in .llm-wiki/config.json" };
    }
    const result = await publishVault(root, out, { dryRun, clean });
    if (dryRun) {
      return {
        exitCode: 0,
        stdout: `Would publish vault to ${out}\nFiles:\n${result.written.map((path) => `- ${path}`).join("\n")}\n${result.removed.length > 0 ? `Would remove:\n${result.removed.map((path) => `- ${path}`).join("\n")}\n` : ""}`,
        stderr: ""
      };
    }
    return {
      exitCode: 0,
      stdout: `Published vault to ${out}\n${result.removed.length > 0 ? `Removed stale files: ${result.removed.length}\n` : ""}`,
      stderr: ""
    };
  }

  if (command === "doctor") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const root = first ?? cwd;
    const report = await doctorVault(root);
    return {
      exitCode: report.ok ? 0 : 1,
      stdout: asJson ? `${JSON.stringify(report, null, 2)}\n` : formatDoctorReport(report),
      stderr: ""
    };
  }

  if (command === "query") {
    const [first, ...queryParts] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const answer = rest.includes("--answer");
    const root = queryParts.length > 0 ? first : cwd;
    const query = queryParts.length > 0 ? queryParts.join(" ") : first;
    if (!query) {
      return { exitCode: 1, stdout: "", stderr: "Usage: llm-wiki query <text>" };
    }
    if (answer) {
      const result = await answerWiki(root, query);
      return { exitCode: 0, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: "" };
    }
    const matches = await queryWiki(root, query);

    if (matches.length === 0) {
      return { exitCode: 0, stdout: JSON.stringify([], null, 2) + "\n", stderr: "" };
    }

    return { exitCode: 0, stdout: `${JSON.stringify(matches, null, 2)}\n`, stderr: "" };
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
    const runner = options.agentRunner ?? new ShellAgentRunner();
    const results: any[] = [];
    for (const rawPath of rawTargets) {
      try {
        results.push(await runIngestTask(root, rawPath, runner));
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Raw file not found:")) {
          return { exitCode: 1, stdout: "", stderr: error.message };
        }
        throw error;
      }
    }
    const dryRunResults = results.filter((result) => result.mode === "dry-run");
    if (dryRunResults.length > 0) {
      await saveIngestRun({
        root,
        record: {
          rawTargets,
          mode: "dry-run"
        },
        prompt: dryRunResults.map((result) => result.prompt).join("\n---\n")
      });
      return {
        exitCode: 0,
        stdout: `No agent command configured. Copy the prompt below into your agent, or set .llm-wiki/config.json, for example:\n{ "agent": { "command": "codex" } }\n\n${dryRunResults.map((result) => result.prompt).join("\n---\n")}`,
        stderr: ""
      };
    }
    const failedResult = results.find((result) => result.mode === "executed" && result.output.exitCode !== 0);
    if (failedResult?.mode === "executed") {
      await saveIngestRun({
        root,
        record: {
          rawTargets,
          mode: "executed"
        },
        prompt: failedResult.prompt,
        stdout: failedResult.output.stdout,
        stderr: failedResult.output.stderr
      });
      return {
        exitCode: failedResult.output.exitCode,
        stdout: failedResult.output.stdout,
        stderr: [
          `Agent command failed with exit code ${failedResult.output.exitCode}.`,
          failedResult.output.stderr
        ].filter(Boolean).join("\n")
      };
    }

    const lintDiagnostics = await lintVault(root, {
      mode: "changed",
      changedFiles: await getChangedFiles(root)
    });
    const lintErrors = lintDiagnostics.filter((diagnostic) => diagnostic.severity === "error");
    const lintWarnings = lintDiagnostics.filter((diagnostic) => diagnostic.severity === "warning");
    const stdout = results.map((result) => {
      if (result.mode === "executed") {
        return result.output.stdout.trim();
      }
      return result.prompt;
    }).filter(Boolean).join("\n");
    const shouldCommit = lintErrors.length === 0;
    if (shouldCommit) {
      // Rebuild search index before commit so it's included
      const index = await buildIndex(root).catch(() => null);
      if (index) await saveIndex(root, index);
    }
    await saveIngestRun({
      root,
      record: {
        rawTargets,
        mode: "executed",
        lint: {
          warnings: lintWarnings.length,
          errors: lintErrors.length
        },
        committed: shouldCommit
      },
      prompt: results.map((result) => result.prompt).join("\n---\n"),
      stdout,
      stderr: results
        .map((result) => result.mode === "executed" ? result.output.stderr : "")
        .filter(Boolean)
        .join("\n")
    });
    const committed = shouldCommit
      ? await commitVaultManagedChanges(root, `ingest raw sources: ${rawTargets.join(", ")}`)
      : false;
    return {
      exitCode: lintErrors.length > 0 ? 1 : 0,
      stdout: `${stdout}\nLint warnings: ${lintWarnings.length}\nLint errors: ${lintErrors.length}\n${committed ? "Committed ingest changes.\n" : ""}`,
      stderr: results
        .map((result) => result.mode === "executed" ? result.output.stderr : "")
        .filter(Boolean)
        .join("\n")
    };
  }

  return { exitCode: 1, stdout: "", stderr: "Unknown command. Run 'llm-wiki --help' for usage." };
}

export function shouldRunMain(
  modulePath: string,
  invokedPath: string | undefined,
  realpath: (path: string) => string = realpathSync
): boolean {
  if (!invokedPath) {
    return false;
  }
  return realpath(modulePath) === realpath(invokedPath);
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

if (shouldRunMain(fileURLToPath(import.meta.url), process.argv[1])) {
  void main();
}
