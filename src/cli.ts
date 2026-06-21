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
import { discoverRawIngestTargets, runIngestTask, prepareRemoveTask, ShellAgentRunner, type AgentRunner } from "./agent.js";
import { commitVaultManagedChanges, getChangedFiles, getDeletedRawFiles } from "./git.js";
import { readConfig } from "./config.js";
import { queryWiki } from "./query.js";
import { buildIndex, saveIndex } from "./search.js";
import { doctorVault, formatDoctorReport } from "./doctor.js";
import { saveIngestRun } from "./runs.js";
import { setIngestStatus, getFailedTargets } from "./ingest-state.js";
import { createStreamProgressReporter, nullProgressReporter, type ProgressReporter } from "./progress.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  cwd?: string;
  agentRunner?: AgentRunner;
  progress?: ProgressReporter;
  quiet?: boolean;
  verbose?: boolean;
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
  const quiet = options.quiet || rest.includes("--quiet");
  const progress = quiet ? nullProgressReporter : options.progress ?? nullProgressReporter;

  if (!command || command === "--help" || command === "-h") {
    return {
      exitCode: 0,
      stdout: `Usage: cask <command> [options]

Commands:
  init [path] [--domains <list>]    Initialize a vault at the given path
                                        Creates directory structure, AGENT files,
                                        wiki management pages, dashboard, templates.
                                        Default: single-domain 'general'.
    --domains <list>                  Comma-separated domains, e.g. "tech:技术,work:工作"
                                        Without --domains, prompts interactively (TTY only)

  ingest [path] [file] [--retry]      Prepare ingest task for changed raw files
                                        --retry: re-run only failed/pending targets
                                        Detects git-changed raw/*.md files.
                                        Without agent config, prints prompt for manual use.
                                        With agent config, executes agent and auto-commits.

  lint [path] [--full] [--json]            Check vault integrity
                                        Changed-scope (default): checks only dirty files.
    --full                            Full vault check (all wiki pages, all raw files)
    --json                            Output JSON instead of Markdown report

  query [path] <text>                Search wiki pages by text (TF-IDF)
                                        Returns JSON with path, title, snippet, score.

  ask [path] <text> [--save]         Ask a question against the wiki (RAG)
                                        Dry-run if no agent configured; prints prompt.
                                        --save: persist answer as a comparison page.

  reindex [path]                     Rebuild the search index (TF-IDF)
                                        Use after manual wiki edits or agent-driven ingest.
                                        Outputs JSON with totalDocs and builtAt.

  links <page> [--json]            Show related/backlinks/sources of a page
  graph [--json] [--domain <id>]   Output wiki graph (mermaid or JSON)
  orphans [--json]                 List wiki pages with no backlinks
  status [path] [--json]           Show ingest queue and uningested raw files
  stats [path] [--json]            Show vault size, distribution, and health
  diff <page> [--full] [--json]    Show git history of a wiki page
  tags [name] [--json]             List all tags or pages with a given tag
  sync [--pull | --push]           Sync vault with git remote (pull --rebase && push)

  publish [path] [--out <dir>]       Export public wiki pages to Astro
                                        Reads publish.out from .cask/config.json.
    --out <dir>                       Override output directory
    --dry-run                         Show files that would be written
    --clean                           Remove stale exported wiki markdown

  doctor [path] [--json]             Check vault environment and configuration

  --quiet                            Suppress progress output
  --verbose                          Show extra progress details when supported
  --help, -h                         Show this help

Examples:
  cask init ./my-wiki
  cask init --domains "tech:技术学习,work:工作"
  cask ingest
  cask ingest --quiet
  cask lint --full
  cask query nohup
  cask query "RAG tradeoffs"
  cask ask "RAG tradeoffs"
  cask ask "tmux vs nohup" --save
  cask reindex
  cask publish --out ../site/src/content
  cask doctor --json

Default workflow:
  cask init
  cask ingest
  cask lint
  cask publish
`,
      stderr: ""
    };
  }

  if (command === "init") {
    progress.step("Initializing vault");
    const [explicitRoot] = rest.filter((arg) => !arg.startsWith("--"));
    const domainsFlagIndex = rest.indexOf("--domains");
    const domainsArg = domainsFlagIndex >= 0 ? rest[domainsFlagIndex + 1] : undefined;
    const root = explicitRoot ?? cwd;
    if (!explicitRoot && await looksLikeCodeProject(root) && !(await exists(join(root, ".cask/config.json")))) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Refusing to initialize a vault in an existing project directory. Choose an explicit vault path, for example: cask init ./my-wiki"
      };
    }

    let domains: DomainDef[] | undefined;
    if (domainsArg) {
      domains = parseDomainsArg(domainsArg);
    } else if (process.stdout.isTTY && process.stdin.isTTY && !explicitRoot) {
      // Interactive mode when no path or --domains given and running in a terminal
      domains = await interactivelyReadDomains();
    }

    progress.step("Writing scaffold files");
    await initVault(root, domains);
    return { exitCode: 0, stdout: `Initialized vault at ${root}\n`, stderr: "" };
  }

  if (command === "lint") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const full = rest.includes("--full");
    const asJson = rest.includes("--json");
    const root = first && !first.startsWith("--") ? first : cwd;
    progress.step(full ? "Running full lint" : "Collecting changed files");
    const changedFiles = full ? [] : await getChangedFiles(root);
    if (!full && changedFiles.length > 0) {
      progress.step("Running changed-scope lint");
    } else if (!full) {
      progress.step("Running full lint");
    }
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

    progress.step("Formatting lint report");
    const report = formatLintReport(diagnostics, []);
    return {
      exitCode: errors.length > 0 ? 1 : 0,
      stdout: report,
      stderr: ""
    };
  }

  if (command === "publish") {
    progress.step("Reading publish config");
    const outFlagIndex = rest.indexOf("--out");
    const explicitOut = outFlagIndex >= 0 ? rest[outFlagIndex + 1] : undefined;
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const root = first && first !== explicitOut ? first : cwd;
    const dryRun = rest.includes("--dry-run");
    const clean = rest.includes("--clean");
    const config = await readConfig(root);
    const out = explicitOut ?? config.publish?.out;
    if (!out) {
      return { exitCode: 1, stdout: "", stderr: "Missing publish.out in .cask/config.json" };
    }
    progress.step(dryRun ? "Previewing publish output" : "Scanning publishable wiki pages");
    const result = await publishVault(root, out, { dryRun, clean });
    if (!dryRun) {
      progress.step("Writing Astro content");
    }
    if (clean) {
      progress.step("Cleaning stale exports");
    }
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
    progress.step("Running doctor checks");
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const root = first ?? cwd;
    const report = await doctorVault(root);
    progress.step("Formatting doctor report");
    return {
      exitCode: report.ok ? 0 : 1,
      stdout: asJson ? `${JSON.stringify(report, null, 2)}\n` : formatDoctorReport(report),
      stderr: ""
    };
  }

  if (command === "query") {
    const [first, ...queryParts] = rest.filter((arg) => !arg.startsWith("--"));
    const root = queryParts.length > 0 ? first : cwd;
    const query = queryParts.length > 0 ? queryParts.join(" ") : first;
    if (!query) {
      return { exitCode: 1, stdout: "", stderr: "Usage: cask query <text>" };
    }
    const matches = await queryWiki(root, query);
    if (matches.length === 0) {
      return { exitCode: 0, stdout: JSON.stringify([], null, 2) + "\n", stderr: "" };
    }
    return { exitCode: 0, stdout: `${JSON.stringify(matches, null, 2)}\n`, stderr: "" };
  }

  if (command === "links") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    if (!first) {
      return { exitCode: 1, stdout: "", stderr: "Usage: cask links <page> [--json]" };
    }
    const { buildRelations } = await import("./relations.js");
    const pagePath = first.replace(/^\[\[/, "").replace(/\]\]$/, "");
    const relations = await buildRelations(cwd);
    if (!relations.pages[pagePath]) {
      return { exitCode: 1, stdout: "", stderr: `Page not found: ${pagePath}` };
    }
    const entry = relations.pages[pagePath];
    if (asJson) {
      return { exitCode: 0, stdout: `${JSON.stringify(entry, null, 2)}\n`, stderr: "" };
    }
    const lines = [
      `Links: ${pagePath}`,
      `  → related (${entry.related.length}): ${entry.related.join(", ") || "(none)"}`,
      `  ← backlinks (${entry.backlinks.length}): ${entry.backlinks.join(", ") || "(none)"}`,
      `  ⛯ sources (${entry.sources.length}): ${entry.sources.join(", ") || "(none)"}`,
    ];
    return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  }

  if (command === "graph") {
    const asJson = rest.includes("--json");
    const domainFlagIndex = rest.indexOf("--domain");
    const domain = domainFlagIndex >= 0 ? rest[domainFlagIndex + 1] : undefined;
    if (domainFlagIndex >= 0 && (!domain || domain.startsWith("--"))) {
      return { exitCode: 1, stdout: "", stderr: "Usage: cask graph [--json] [--domain <id>]\n--domain requires a value" };
    }
    const positional = rest.filter((arg, i) => !arg.startsWith("--") && (domainFlagIndex < 0 || i !== domainFlagIndex + 1));
    const root = positional[0] ?? cwd;
    const { buildRelations } = await import("./relations.js");
    const relations = await buildRelations(root);
    let entries = Object.entries(relations.pages);
    // Filter by wiki path prefix; relations.ts does not expose frontmatter domain.
    if (domain) {
      entries = entries.filter(([path]) => path.startsWith(`wiki/${domain}/`));
    }
    const nodeLimit = 200;
    const truncated = entries.length > nodeLimit;
    const used = truncated ? entries.slice(0, nodeLimit) : entries;
    const usedPaths = new Set(used.map(([p]) => p));
    if (asJson) {
      const nodes = used.map(([path]) => {
        const title = path.split("/").pop()!.replace(/\.md$/, "");
        return { path, title, domain: path.split("/")[1] ?? "" };
      });
      const edges: { from: string; to: string }[] = [];
      for (const [path, entry] of used) {
        for (const target of entry.related) {
          if (usedPaths.has(target)) {
            edges.push({ from: path, to: target });
          }
        }
      }
      const out = { nodes, edges, builtAt: relations.builtAt, ...(truncated ? { truncated: true } : {}) };
      return { exitCode: 0, stdout: `${JSON.stringify(out, null, 2)}\n`, stderr: "" };
    }
    const lines = ["graph LR"];
    for (const [path, entry] of used) {
      const label = path.split("/").pop()!.replace(/\.md$/, "");
      const safeId = path.replace(/[^a-zA-Z0-9]/g, "_");
      lines.push(`  ${safeId}["${label}"]`);
      for (const target of entry.related) {
        if (usedPaths.has(target)) {
          lines.push(`  ${safeId} --> ${target.replace(/[^a-zA-Z0-9]/g, "_")}`);
        }
      }
    }
    if (truncated) {
      lines.push(`  %% truncated: ${entries.length} nodes, showing ${nodeLimit}. Use --domain to narrow.`);
    }
    return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  }

  if (command === "orphans") {
    const asJson = rest.includes("--json");
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const root = first ?? cwd;
    const { buildRelations } = await import("./relations.js");
    const relations = await buildRelations(root);
    const orphans = Object.entries(relations.pages)
      .filter(([, entry]) => entry.backlinks.length === 0)
      .map(([path]) => path)
      .sort();
    if (asJson) {
      return { exitCode: 0, stdout: `${JSON.stringify(orphans, null, 2)}\n`, stderr: "" };
    }
    if (orphans.length === 0) {
      return { exitCode: 0, stdout: "No orphan pages.\n", stderr: "" };
    }
    return {
      exitCode: 0,
      stdout: `Orphan pages (${orphans.length}):\n${orphans.map((p) => `  - ${p}`).join("\n")}\n`,
      stderr: ""
    };
  }

  if (command === "status") {
    const asJson = rest.includes("--json");
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const root = first ?? cwd;
    const { collectStatus } = await import("./status.js");
    const report = await collectStatus(root);
    if (asJson) {
      return { exitCode: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr: "" };
    }
    if (report.allCaughtUp) {
      return { exitCode: 0, stdout: "All caught up.\n", stderr: "" };
    }
    const lines: string[] = [];
    if (report.failedItems.length > 0) {
      lines.push(`Ingest queue (${report.failedItems.length}):`);
      for (const item of report.failedItems) {
        const age = Math.round((Date.now() - item.updatedAt) / 60000);
        lines.push(`  - ${item.path}   [${item.status}] ${age}m ago${item.error ? `: ${item.error}` : ""}`);
      }
    }
    if (report.uningestedRaw.length > 0) {
      lines.push(`Uningested raw (${report.uningestedRaw.length}):`);
      for (const p of report.uningestedRaw) {
        lines.push(`  - ${p}`);
      }
    }
    return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  }

  if (command === "stats") {
    const asJson = rest.includes("--json");
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const root = first ?? cwd;
    const { collectStats, STALE_DAYS } = await import("./stats.js");
    const stats = await collectStats(root);
    if (asJson) {
      return { exitCode: 0, stdout: `${JSON.stringify(stats, null, 2)}\n`, stderr: "" };
    }
    const lines: string[] = [];
    lines.push(`Pages: ${stats.pages} (${Object.entries(stats.byType).map(([t, c]) => `${t} ${c}`).join(", ") || "none"})`);
    lines.push(`Domains: ${Object.entries(stats.byDomain).map(([d, c]) => `${d} (${c})`).join(", ") || "none"}`);
    lines.push(`Status: ${Object.entries(stats.byStatus).map(([s, c]) => `${s} ${c}`).join(" | ")}`);
    lines.push(`Tags top: ${stats.topTags.map((t) => `${t.tag}(${t.count})`).join(", ") || "none"}`);
    lines.push(`Stale (not updated in ${STALE_DAYS}d): ${stats.stalePages.length} pages`);
    lines.push(`Ingest activity: ${stats.ingestActivity.runs} runs, ${stats.ingestActivity.filesIngested} files ingested`);
    lines.push(`Index: ${stats.indexDocs} docs, built ${stats.indexBuiltAt ? new Date(stats.indexBuiltAt).toISOString().slice(0, 16) : "never"}`);
    return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  }

  if (command === "diff") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const full = rest.includes("--full");
    if (!first) {
      return { exitCode: 1, stdout: "", stderr: "Usage: cask diff <page> [--full] [--json]" };
    }
    const pagePath = first.replace(/^\[\[/, "").replace(/\]\]$/, "");
    const { getPageHistory } = await import("./git.js");
    const commits = await getPageHistory(cwd, pagePath, full ? 50 : 5);
    if (commits.length === 0) {
      return { exitCode: 1, stdout: "", stderr: `No history found for: ${pagePath}` };
    }
    if (asJson) {
      return { exitCode: 0, stdout: `${JSON.stringify({ path: pagePath, commits }, null, 2)}\n`, stderr: "" };
    }
    const lines = [`${pagePath} (${commits.length} commits)`];
    for (const c of commits) {
      lines.push(`${c.date.slice(0, 16)}  ${c.hash.slice(0, 7)}  ${c.subject}`);
    }
    if (full) {
      try {
        const { execFileSync } = await import("node:child_process");
        const patch = execFileSync("git", ["log", "-p", `-${commits.length}`, "--", pagePath], { cwd, encoding: "utf8" });
        lines.push("", patch);
      } catch { /* skip patch */ }
    }
    return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  }

  if (command === "tags") {
    const positional = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const { collectTags } = await import("./tags.js");
    const tags = await collectTags(cwd);
    if (positional.length === 0) {
      if (asJson) {
        const obj: Record<string, number> = {};
        for (const t of tags) obj[t.tag] = t.count;
        return { exitCode: 0, stdout: `${JSON.stringify(obj, null, 2)}\n`, stderr: "" };
      }
      const lines = tags.map((t) => `${t.tag} (${t.count})`);
      return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
    }
    const name = positional[0];
    const found = tags.find((t) => t.tag === name);
    if (!found) {
      return { exitCode: 0, stdout: asJson ? "{}\n" : `No pages tagged: ${name}\n`, stderr: "" };
    }
    if (asJson) {
      return { exitCode: 0, stdout: `${JSON.stringify({ tag: name, pages: found.pages }, null, 2)}\n`, stderr: "" };
    }
    return { exitCode: 0, stdout: `${name} (${found.count}):\n${found.pages.map((p) => `  - ${p}`).join("\n")}\n`, stderr: "" };
  }

  if (command === "sync") {
    const pull = rest.includes("--pull");
    const push = rest.includes("--push");
    const direction = pull ? "pull" : push ? "push" : "both";
    const { syncVault } = await import("./git.js");
    const result = await syncVault(cwd, direction);
    return {
      exitCode: result.ok ? 0 : 1,
      stdout: result.stdout,
      stderr: result.stderr
    };
  }

  if (command === "reindex") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const root = first ?? cwd;
    progress.step("Rebuilding search index");
    const index = await buildIndex(root).catch(() => null);
    if (!index) {
      return { exitCode: 1, stdout: "", stderr: "Failed to build search index.\n" };
    }
    await saveIndex(root, index);
    progress.step(`Index rebuilt: ${index.totalDocs} documents`);
    return {
      exitCode: 0,
      stdout: `${JSON.stringify({ totalDocs: index.totalDocs, builtAt: index.builtAt }, null, 2)}\n`,
      stderr: "",
    };
  }

  if (command === "ask") {
    const positional = rest.filter((arg) => !arg.startsWith("--"));
    const save = rest.includes("--save");
    let root = cwd;
    let query = "";
    if (positional.length === 1) {
      query = positional[0];
    } else if (positional.length > 1) {
      // Heuristic: if first arg is an existing directory, treat it as vault path; else join all as query.
      const { stat } = await import("node:fs/promises");
      let firstIsDir = false;
      try { firstIsDir = (await stat(positional[0])).isDirectory(); } catch { firstIsDir = false; }
      if (firstIsDir) {
        root = positional[0];
        query = positional.slice(1).join(" ");
      } else {
        query = positional.join(" ");
      }
    }
    if (!query) {
      return { exitCode: 1, stdout: "", stderr: "Usage: cask ask <text> [--save]" };
    }
    const { runAsk, saveAskComparison } = await import("./ask.js");
    const runner = options.agentRunner ?? new ShellAgentRunner();
    const result = await runAsk(root, query, runner);
    if (result.mode === "dry-run") {
      return {
        exitCode: 0,
        stdout: `No agent command configured. Copy the prompt below into your agent, or set .cask/config.json:\n{ "agent": { "command": "pi -p" } }\n\n${result.prompt}`,
        stderr: ""
      };
    }
    const citations = result.matches.map((m) => `- ${m.path} (score ${m.score.toFixed(3)})`).join("\n");
    if (!save) {
      return {
        exitCode: result.output.exitCode !== 0 ? 1 : 0,
        stdout: `${result.answer}\n\nCitations:\n${citations}\n`,
        stderr: result.output.stderr
      };
    }
    try {
      progress.step("Saving comparison page");
      const { wikiPath } = await saveAskComparison(root, query, result.answer, result.matches);
      progress.step("Running changed-scope lint");
      const lintDiagnostics = await lintVault(root, { mode: "changed", changedFiles: await getChangedFiles(root) });
      const lintErrors = lintDiagnostics.filter((d) => d.severity === "error");
      if (lintErrors.length === 0) {
        progress.step("Rebuilding search index");
        const index = await buildIndex(root).catch(() => null);
        if (index) await saveIndex(root, index);
      }
      const committed = lintErrors.length === 0
        ? await commitVaultManagedChanges(root, `ask: ${query}`)
        : false;
      return {
        exitCode: lintErrors.length > 0 ? 1 : 0,
        stdout: `${result.answer}\n\nCitations:\n${citations}\nSaved: ${wikiPath}\nLint errors: ${lintErrors.length}\n${committed ? "Committed ask comparison.\n" : ""}`,
        stderr: lintErrors.length > 0 ? lintErrors.map((d) => `${d.path}: ${d.message}`).join("\n") : ""
      };
    } catch (err) {
      return { exitCode: 1, stdout: "", stderr: `Failed to save comparison: ${(err as Error).message}` };
    }
  }

  if (command === "ingest") {
    progress.step("Discovering ingest targets");
    const retry = rest.includes("--retry");
    const positional = rest.filter((arg) => !arg.startsWith("--"));
    const first = positional[0];
    const second = positional[1];
    const root = retry ? cwd : (second ? first : cwd);
    const explicitRawPath = retry ? undefined : (second ?? first);
    let rawTargets: string[];
    let deletedTargets: string[];
    if (retry) {
      rawTargets = await getFailedTargets(root);
      deletedTargets = [];
    } else {
      rawTargets = explicitRawPath
        ? [explicitRawPath]
        : discoverRawIngestTargets(await getChangedFiles(root));
      deletedTargets = explicitRawPath ? [] : await getDeletedRawFiles(root);
    }
    const allTargets = [...rawTargets, ...deletedTargets.map((path) => `-${path}`)];
    if (rawTargets.length === 0 && deletedTargets.length === 0) {
      return { exitCode: 0, stdout: "No changed raw markdown files to ingest.\n", stderr: "" };
    }
    progress.detail(`${rawTargets.length} to ingest, ${deletedTargets.length} to clean up`);
    progress.step("Preparing ingest tasks");
    const ingestConfig = await readConfig(root);
    const runner = options.agentRunner ?? new ShellAgentRunner();
    const results: any[] = [];
    for (const rawPath of rawTargets) {
      await setIngestStatus(root, rawPath, "pending");
      try {
        progress.detail(rawPath);
        if (ingestConfig.agent?.command) {
          progress.step(`Running agent: ${ingestConfig.agent.command}`);
        }
        const r = await runIngestTask(root, rawPath, runner);
        results.push(r);
        if (r.mode === "executed" && r.output.exitCode !== 0) {
          await setIngestStatus(root, rawPath, "failed", { error: `agent exit ${r.output.exitCode}` });
        } else {
          await setIngestStatus(root, rawPath, "done");
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        await setIngestStatus(root, rawPath, "failed", { error: msg });
        if (error instanceof Error && error.message.startsWith("Raw file not found:")) {
          return { exitCode: 1, stdout: "", stderr: error.message };
        }
        throw error;
      }
    }
    for (const rawPath of deletedTargets) {
      progress.detail(`removed: ${rawPath}`);
      if (ingestConfig.agent?.command) {
        progress.step(`Running agent: cleanup for ${rawPath}`);
        const task = prepareRemoveTask(rawPath);
        const output = await runner.run({
          command: ingestConfig.agent.command,
          prompt: task.prompt,
          cwd: root
        });
        results.push({ mode: "executed", prompt: task.prompt, output });
        if (output.exitCode !== 0) {
          await setIngestStatus(root, rawPath, "failed", { error: `agent exit ${output.exitCode}` });
        } else {
          await setIngestStatus(root, rawPath, "done");
        }
      } else {
        results.push({ mode: "dry-run", prompt: prepareRemoveTask(rawPath).prompt });
      }
    }
    const dryRunResults = results.filter((result) => result.mode === "dry-run");
    if (dryRunResults.length > 0) {
      progress.step("No agent command configured; printing prompt");
      progress.step("Writing ingest audit run");
      await saveIngestRun({
        root,
        record: {
          rawTargets,
          deletedTargets,
          mode: "dry-run"
        },
        prompt: dryRunResults.map((result) => result.prompt).join("\n---\n")
      });
      return {
        exitCode: 0,
        stdout: `No agent command configured. Copy the prompt below into your agent, or set .cask/config.json, for example:\n{ "agent": { "command": "codex" } }\n\n${dryRunResults.map((result) => result.prompt).join("\n---\n")}`,
        stderr: ""
      };
    }
    const failedResult = results.find((result) => result.mode === "executed" && result.output.exitCode !== 0);
    if (failedResult?.mode === "executed") {
      progress.step("Writing ingest audit run");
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

    progress.step("Running changed-scope lint");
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
      progress.step("Rebuilding search index");
      // Rebuild search index before commit so it's included
      const index = await buildIndex(root).catch(() => null);
      if (index) await saveIndex(root, index);
    }
    progress.step("Writing ingest audit run");
    await saveIngestRun({
      root,
      record: {
        rawTargets,
        deletedTargets,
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
    let committed = false;
    if (shouldCommit) {
      progress.step("Committing vault-managed changes");
      const parts: string[] = [];
      if (rawTargets.length > 0) parts.push(`ingest: ${rawTargets.join(", ")}`);
      if (deletedTargets.length > 0) parts.push(`remove: ${deletedTargets.join(", ")}`);
      committed = await commitVaultManagedChanges(root, parts.join("; "));
    }
    return {
      exitCode: lintErrors.length > 0 ? 1 : 0,
      stdout: `${stdout}\nLint warnings: ${lintWarnings.length}\nLint errors: ${lintErrors.length}\n${committed ? "Committed ingest changes.\n" : ""}`,
      stderr: results
        .map((result) => result.mode === "executed" ? result.output.stderr : "")
        .filter(Boolean)
        .join("\n")
    };
  }

  return { exitCode: 1, stdout: "", stderr: "Unknown command. Run 'cask --help' for usage." };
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
  const args = process.argv.slice(2);
  const progress = createStreamProgressReporter(process.stderr, { quiet: args.includes("--quiet") });
  const result = await runCli(args, { progress });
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
