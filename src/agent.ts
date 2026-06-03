import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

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

type IngestResult =
  | { mode: "dry-run"; prompt: string }
  | { mode: "executed"; prompt: string; output: AgentRunOutput };

interface Config {
  agent?: {
    command?: string;
  };
}

export function discoverRawIngestTargets(changedFiles: string[]): string[] {
  return changedFiles
    .filter((path) => path.startsWith("raw/") && path.endsWith(".md"))
    .sort();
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

  return {
    rawPath,
    prompt: `You are maintaining a local-first LLM Wiki.

Load these project rules before editing:
1. wiki/hot.md if it exists
2. AGENT.md
3. AGENT-workflows.md
4. AGENT-schema.md when creating or updating wiki pages

Ingest this raw file:
${rawPath}

Rules:
- Treat raw/ as read-only. Do not modify, rename, or delete raw files.
- Write updates only under wiki/.
- Keep factual claims traceable to raw/ sources.
- Preserve human editorial notes when updating wiki pages.
- Run llm-wiki lint after changes and fix any errors.

Expected output:
- source summary page
- updated concept/entity/map pages when relevant
- updated index/log/hot files when relevant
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
