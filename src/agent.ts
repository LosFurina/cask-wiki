import { access, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { ensureDomainStructure } from "./init.js";

export interface AgentTask {
  rawPath: string;
  prompt: string;
}

export interface AgentRunInput {
  command: string;
  prompt: string;
  cwd: string;
}

export interface AgentRunOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface AgentRunner {
  run(input: AgentRunInput): Promise<AgentRunOutput>;
}

export interface AgentInvocation {
  command: string;
  args: string[];
  shell: boolean;
}

type IngestResult =
  | { mode: "dry-run"; prompt: string }
  | { mode: "executed"; prompt: string; output: AgentRunOutput };

interface Config {
  agent?: {
    command?: string;
  };
}

export function resolveAgentInvocation(command: string): AgentInvocation {
  const trimmed = command.trim();
  if (trimmed === "codex") {
    return { command: "codex", args: ["--ask-for-approval", "never", "--sandbox", "workspace-write", "exec", "-"], shell: false };
  }
  if (trimmed === "claude") {
    return { command: "claude", args: ["--print"], shell: false };
  }
  return { command: trimmed, args: [], shell: true };
}

export class ShellAgentRunner implements AgentRunner {
  async run(input: AgentRunInput): Promise<AgentRunOutput> {
    return new Promise((resolve) => {
      const invocation = resolveAgentInvocation(input.command);
      const child = spawn(invocation.command, invocation.args, {
        cwd: input.cwd,
        stdio: ["pipe", "pipe", "pipe"],
        shell: invocation.shell
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.on("close", (code) => {
        resolve({ exitCode: code ?? 1, stdout, stderr });
      });
      child.stdin.end(input.prompt);
    });
  }
}

export function discoverRawIngestTargets(changedFiles: string[]): string[] {
  return changedFiles
    .filter((path) => path.startsWith("raw/") && path.endsWith(".md"))
    .sort();
}

export function domainFromRawPath(rawPath: string): string {
  const parts = rawPath.split("/");
  if (parts[0] !== "raw" || parts.length < 4) {
    return "general";
  }
  return parts[1] || "general";
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readConfig(root: string): Promise<Config> {
  const configPath = join(root, ".llm-wiki/config.json");
  if (!(await exists(configPath))) {
    return {};
  }
  return JSON.parse(await readFile(configPath, "utf8")) as Config;
}

export async function prepareIngestTask(root: string, rawPath: string): Promise<AgentTask> {
  if (!(await exists(join(root, rawPath)))) {
    throw new Error(`Raw file not found: ${rawPath}`);
  }
  const domain = domainFromRawPath(rawPath);
  await ensureDomainStructure(root, domain);

  return {
    rawPath,
    prompt: `You are maintaining a local-first LLM Wiki.

Before doing anything, load the vault context in this order:
1. Read wiki/hot.md if it exists.
2. Read AGENT.md.
3. Read wiki/index.md.
4. Read AGENT-workflows.md.
5. Read AGENT-schema.md.
6. Read AGENT-writing.md if it exists.

Ingest this raw file:
${rawPath}

Detected domain: ${domain}

Rules:
- Treat raw/ as read-only. Do not modify, rename, or delete raw files.
- Write updates only under wiki/.
- Write domain pages under wiki/${domain}/.
- Use frontmatter domain: [${domain}] unless the source is clearly cross-domain.
- Keep factual claims traceable to raw/ sources.
- Preserve human editorial notes when updating wiki pages.
- Run llm-wiki lint after changes and fix any errors.

Ingest workflow:
1. Read the full raw document.
2. Decide the domain from the path and content. The initial path-based domain is ${domain}; mark multiple domains only if the source is clearly cross-domain.
3. Extract 2-3 core takeaways and notable claims from the raw document for your own working context.
4. Create a source summary page under wiki/${domain}/sources/.
5. Update or create entity pages under wiki/${domain}/entities/ when the source mentions people, organizations, products, models, tools, or datasets.
6. Update or create concept pages under wiki/${domain}/concepts/ when the source defines or materially changes concepts, methods, patterns, or practices.
7. Cross-domain check: scan existing wiki pages in other domains for related pages that should be linked or updated.
8. Conflict handling: when the new source conflicts with existing wiki content, do not delete the old content. Add a blockquote marker using this form:
   > ⚠️ **Conflict**: Source A says X, but source B says Y. Needs further verification.
9. Update affected pages' related links using Obsidian wikilink paths.
10. Update wiki/index.md with new or changed pages in the relevant domain section.
11. Append to wiki/log.md with the raw path, created pages, updated pages, conflicts, and cross-domain updates.
12. Update wiki/hot.md with a short session summary, active pages, unresolved questions, and latest operation.

Final report:
- raw file ingested
- pages created
- pages updated
- conflicts found
- cross-domain updates
- lint result
`
  };
}

export async function runIngestTask(root: string, rawPath: string, runner?: AgentRunner): Promise<IngestResult> {
  const task = await prepareIngestTask(root, rawPath);
  const config = await readConfig(root);

  if (!config.agent?.command || !runner) {
    return { mode: "dry-run", prompt: task.prompt };
  }

  const output = await runner.run({
    command: config.agent.command,
    prompt: task.prompt,
    cwd: root
  });

  return { mode: "executed", prompt: task.prompt, output };
}

export function prepareRemoveTask(rawPath: string): AgentTask {
  return {
    rawPath,
    prompt: `A raw source file has been deleted:
${rawPath}

Find all wiki pages that reference this file in their \`sources:\` frontmatter field.
For each affected page:
1. Remove the deleted source from the \`sources:\` list.
2. Update \`source_count\` to match the new list length.
3. If no sources remain, mark the page as \`status: deprecated\`.
4. If sources remain, add a note: \`> ⚠️ Source deleted: ${rawPath}\`

Do NOT delete any wiki pages. Use status: deprecated if orphaned.
Update wiki/log.md and wiki/hot.md with a note about the removal.
Run llm-wiki lint after changes and fix any errors.
`
  };
}
