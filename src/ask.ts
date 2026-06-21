import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { join, dirname } from "node:path";
import matter from "gray-matter";
import { search, type SearchResult } from "./search.js";
import { readConfig } from "./config.js";
import { ShellAgentRunner } from "./agent.js";
import type { AgentRunner, AgentRunOutput } from "./agent.js";
import { slugFromWikiPath } from "./slug.js";
import { validateWikiPage } from "./schema.js";

export const ASK_TOP_K = 5;

export type AskResult =
  | { mode: "dry-run"; prompt: string; answer: string; matches: SearchResult[] }
  | { mode: "executed"; prompt: string; answer: string; matches: SearchResult[]; output: AgentRunOutput };

export function buildAskPrompt(query: string, contextPages: SearchResult[]): string {
  const contextBlock = contextPages
    .map((m) => `### [${m.path}]\n${m.snippet}`)
    .join("\n\n");
  return `You are answering a question against a local-first LLM Wiki.

Context pages (ranked by relevance):
${contextBlock || "(no matching wiki pages found)"}

Question: ${query}

Rules:
- Answer the question using only the context above and the wiki pages it references.
- You MUST cite sources inline as [wiki/<path>] for each claim.
- If the context is insufficient to answer confidently, say so explicitly: "本地 wiki 无足够信息".
- Keep the answer concise and factual.

Answer:`;
}

export async function prepareAskTask(root: string, query: string): Promise<{ prompt: string; matches: SearchResult[] }> {
  const matches = await search(root, query);
  const top = matches.slice(0, ASK_TOP_K);
  const prompt = buildAskPrompt(query, top);
  return { prompt, matches: top };
}

export async function runAsk(root: string, query: string, runner?: AgentRunner): Promise<AskResult> {
  const { prompt, matches } = await prepareAskTask(root, query);
  const config = await readConfig(root);
  const effectiveRunner = runner ?? (config.agent?.command ? new ShellAgentRunner() : undefined);
  if (!config.agent?.command || !effectiveRunner) {
    return { mode: "dry-run", prompt, answer: "", matches };
  }
  const output = await effectiveRunner.run({
    command: config.agent.command,
    prompt,
    cwd: root,
  });
  return { mode: "executed", prompt, answer: output.stdout, matches, output };
}

function pickDomain(matches: SearchResult[]): string {
  const counts = new Map<string, number>();
  for (const m of matches) {
    const parts = m.path.split("/");
    const domain = parts[1] ?? "general";
    counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  if (counts.size === 0) return "general";
  let best = "";
  let bestCount = -1;
  for (const [d, c] of counts) {
    if (c > bestCount) { best = d; bestCount = c; }
  }
  return best;
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true; } catch { return false; }
}

async function uniqueComparisonPath(root: string, domain: string, baseSlug: string): Promise<string> {
  let candidate = join("wiki", domain, "comparisons", `${baseSlug}.md`);
  let n = 2;
  while (await exists(join(root, candidate))) {
    candidate = join("wiki", domain, "comparisons", `${baseSlug}-${n}.md`);
    n++;
  }
  return candidate;
}

export async function saveAskComparison(
  root: string,
  query: string,
  answer: string,
  matches: SearchResult[]
): Promise<{ wikiPath: string }> {
  const domain = pickDomain(matches);
  await mkdir(join(root, "wiki", domain, "comparisons"), { recursive: true });
  const baseSlug = slugFromWikiPath(`${query}.md`) || "ask";
  const wikiPath = await uniqueComparisonPath(root, domain, baseSlug);

  const sources: string[] = [];
  const related = matches.map((m) => m.path);
  for (const m of matches) {
    try {
      const md = await readFile(join(root, m.path), "utf8");
      const parsed = matter(md);
      if (Array.isArray(parsed.data.sources)) {
        for (const s of parsed.data.sources) {
          if (typeof s === "string" && !sources.includes(s)) sources.push(s);
        }
      }
    } catch { /* skip */ }
  }

  const now = new Date().toISOString();
  const frontmatter = {
    type: "comparison",
    domain: [domain],
    title: (query.trim() || "ask").slice(0, 80),
    aliases: [],
    created: now,
    updated: now,
    sources,
    source_count: sources.length,
    related,
    tags: ["ask-generated"],
    status: "active",
    confidence: "medium",
    published: false,
    visibility: "private",
    slug: baseSlug,
    human_edited: false,
  };
  const body = matter.stringify(answer.trimStart(), frontmatter);
  await mkdir(dirname(join(root, wikiPath)), { recursive: true });
  await writeFile(join(root, wikiPath), body, "utf8");
  const validation = validateWikiPage(body, wikiPath);
  if (validation.diagnostics.some((d) => d.severity === "error")) {
    throw new Error(`comparison page failed schema validation: ${validation.diagnostics.map((d) => d.message).join("; ")}`);
  }
  return { wikiPath };
}
