import { mkdir, writeFile } from "node:fs/promises";
import { ensureGitRepository } from "./git.js";

const defaultDomain = "general";

const sharedDirectories = [
  "wiki/maps",
  "schema",
  "templates",
  ".llm-wiki"
];

function domainDirectories(domain: string): string[] {
  return [
    `raw/${domain}/articles`,
    `raw/${domain}/papers`,
    `raw/${domain}/transcripts`,
    `raw/${domain}/data`,
    `raw/${domain}/assets`,
    `wiki/${domain}/sources`,
    `wiki/${domain}/concepts`,
    `wiki/${domain}/entities`,
    `wiki/${domain}/comparisons`,
    `wiki/${domain}/maps`
  ];
}

const files: Record<string, string> = {
  "AGENT.md": `# LLM Wiki Agent

You are the maintainer of this local-first LLM Wiki.

- Read raw/ as immutable source material.
- Write wiki/ as structured knowledge.
- Keep factual claims traceable to raw/ sources.
`,
  "AGENT-schema.md": `# AGENT-schema.md

Wiki pages must follow the schema in schema/page.schema.json.
`,
  "AGENT-workflows.md": `# AGENT-workflows.md

Core workflows: ingest, query, lint, publish.
`,
  "AGENT-writing.md": `# AGENT-writing.md

## Writing Rules

1. Use concise, source-backed prose.
2. Keep factual claims traceable to raw/ sources.
3. Use Obsidian wikilinks for related wiki pages.
4. Mark conflicts instead of deleting old conclusions.
5. Preserve human editorial notes when updating pages.
`,
  "wiki/index.md": `# Wiki Index

## General (\`general\`)

_No pages yet._
`,
  "wiki/log.md": `---
type: log
title: "Operation Log"
---

# Wiki Operation Log
`,
  "wiki/hot.md": `---
type: meta
title: "Session Hot Cache"
---

# Session Hot Cache
`,
  "schema/page.schema.json": `{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "LLM Wiki Page"
}
`,
  ".llm-wiki/config.json": `{
  "vault": ".",
  "domain": "general",
  "agent": {},
  "publish": {}
}
`
};

export async function ensureDomainStructure(root: string, domain: string): Promise<void> {
  for (const directory of domainDirectories(domain)) {
    await mkdir(`${root}/${directory}`, { recursive: true });
  }
}

export async function initVault(root: string): Promise<void> {
  await mkdir(root, { recursive: true });
  await ensureGitRepository(root);

  for (const directory of sharedDirectories) {
    await mkdir(`${root}/${directory}`, { recursive: true });
  }
  await ensureDomainStructure(root, defaultDomain);

  for (const [path, content] of Object.entries(files)) {
    await writeFile(`${root}/${path}`, content, { encoding: "utf8", flag: "wx" }).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") {
        return;
      }
      throw error;
    });
  }
}
