# Karpathy LLM Wiki

Local-first LLM Wiki CLI for turning saved raw sources into an Obsidian-friendly wiki and an Astro-publishable public knowledge site.

The product model is simple:

- `raw/` is the immutable source of truth. Humans add files here; agents should only read it.
- `wiki/` is the compiled knowledge layer. Agents maintain it, humans can edit it.
- `git` is the state machine. Changed raw files drive ingest, changed wiki files drive changed lint, and every agent edit is auditable.

## Install

```bash
npm install
npm run build
```

For local development, run the built CLI directly:

```bash
node dist/src/cli.js init ./my-wiki
```

Or link it globally:

```bash
npm link
llm-wiki init ./my-wiki
```

## Quick Start

Create a vault:

```bash
llm-wiki init ./my-wiki
cd my-wiki
```

This creates the vault structure, initializes `git` if needed, and writes `.llm-wiki/config.json`.

`llm-wiki init` with no path is only for an empty directory that you want to become a vault. If the current directory looks like an existing code project, the CLI refuses to initialize there and asks for an explicit vault path.

Add a source:

```bash
mkdir -p raw/general/articles
cp ~/Downloads/rag-notes.md raw/general/articles/rag-notes.md
```

Prepare ingest work for the changed raw files:

```bash
llm-wiki ingest
```

In v1, ingest generates a tool-agnostic task prompt for a general agent. You decide whether to run that task with Codex, Claude, Cursor, Gemini CLI, or another agent. The prompt tells the agent to read `raw/`, write only under `wiki/`, preserve human edits, follow the ingest workflow, and run lint after changes.

Check the vault:

```bash
llm-wiki lint
```

Check the local environment and vault setup:

```bash
llm-wiki doctor
```

Publish public pages to Astro:

```bash
llm-wiki publish
```

## Default Workflow

Normal usage should not require arguments:

```bash
llm-wiki init
llm-wiki ingest
llm-wiki query background
llm-wiki query "background command" --answer
llm-wiki lint
llm-wiki publish
llm-wiki doctor
```

The defaults are:

- `init` uses the current directory.
- `ingest` uses git changed/untracked `raw/**/*.md` files, writes an audit record under `.llm-wiki/runs/`, then commits successful ingest changes.
- `query` searches local `wiki/**/*.md` pages and returns JSON matches. `--answer` returns a local extractive answer with wiki and raw-source citations.
- `lint` uses changed-scope lint when the git worktree is dirty, otherwise full lint.
- `publish` reads `publish.out` from `.llm-wiki/config.json`.
- `doctor` checks git, config, vault structure, agent command, publish output, and search index health.

Arguments exist only as escape hatches:

```bash
llm-wiki init ./my-wiki
llm-wiki init /path/to/vault
llm-wiki ingest raw/general/articles/foo.md
llm-wiki query /path/to/vault "background command"
llm-wiki query "background command" --answer
llm-wiki lint --full
llm-wiki publish --out ../site/src/content
llm-wiki publish --dry-run
llm-wiki publish --clean
llm-wiki doctor --json
```

## Domains

Domains are path-based. A raw file under `raw/<domain>/...` belongs to that domain by default.

Example:

```bash
mkdir -p raw/ai/articles
cp ~/Downloads/model-notes.md raw/ai/articles/model-notes.md

llm-wiki ingest
```

The ingest prompt will detect `ai` from `raw/ai/articles/model-notes.md`, create the matching `wiki/ai/` directories if needed, and tell the agent to write domain pages under `wiki/ai/`.

The expected domain structure is:

```text
raw/ai/articles/
raw/ai/papers/
raw/ai/transcripts/
raw/ai/data/
raw/ai/assets/
wiki/ai/sources/
wiki/ai/concepts/
wiki/ai/entities/
wiki/ai/comparisons/
wiki/ai/maps/
```

`llm-wiki lint` warns when a `raw/<domain>` exists without a matching `wiki/<domain>` directory.

## Vault Layout

```text
.
├── raw/
│   └── general/
│       ├── articles/
│       ├── papers/
│       ├── transcripts/
│       ├── data/
│       └── assets/
├── wiki/
│   ├── general/
│   │   ├── sources/
│   │   ├── concepts/
│   │   ├── entities/
│   │   ├── comparisons/
│   │   └── maps/
│   ├── index.md
│   ├── log.md
│   └── hot.md
├── schema/
├── templates/
├── .llm-wiki/
│   └── config.json
├── AGENT.md
├── AGENT-schema.md
├── AGENT-writing.md
└── AGENT-workflows.md
```

## Page Schema

Wiki knowledge pages use YAML frontmatter so the CLI, Obsidian, agents, and Astro can agree on structure.

Example:

```md
---
type: concept
domain: [general]
title: "RAG"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/rag-notes.md
source_count: 1
related: []
tags: [retrieval]
status: active
confidence: medium
published: true
visibility: public
---

# RAG

Source-backed summary.
```

Important fields:

- `sources` must point to files under `raw/`.
- `source_count` must match `sources.length`.
- `published: true` plus `visibility: public` is required for Astro export.
- `visibility: private` is never exported.

## Lint

`llm-wiki lint` is a safety gate, not busywork.

When the git worktree is dirty, lint checks the changed scope:

- changed wiki page schema
- changed raw files that are not referenced by wiki pages
- source paths
- related paths
- Obsidian `[[wikilink]]` targets

When the worktree is clean, lint checks the whole vault.

Force full lint:

```bash
llm-wiki lint --full
```

## Query

`llm-wiki query <text>` performs a local text search over `wiki/**/*.md` and returns JSON results with `path`, `title`, `snippet`, and `score`.

```bash
llm-wiki query nohup
```

This is intentionally simple in v1: it is for finding existing wiki pages, not for asking an LLM to synthesize an answer.

For a citation-oriented local answer, use:

```bash
llm-wiki query "RAG tradeoffs" --answer
```

This returns JSON with an extractive `answer`, cited wiki paths, and the raw `sources` declared in each cited page. It does not call an external model.

## Publish to Astro

Configure the Astro content output once:

```json
{
  "vault": ".",
  "domain": "general",
  "agent": {},
  "publish": {
    "out": "../my-astro-site/src/content"
  }
}
```

Then publish:

```bash
llm-wiki publish
```

Preview without writing files:

```bash
llm-wiki publish --dry-run
```

Remove stale exported wiki markdown files that are no longer publishable:

```bash
llm-wiki publish --clean
```

The exporter writes:

```text
../my-astro-site/src/content/
├── wiki/
│   └── <slug>.md
└── relations.json
```

It rewrites Obsidian wikilinks such as:

```md
[[wiki/general/concepts/llm-wiki.md]]
```

into Astro routes:

```md
[LLM Wiki](/wiki/llm-wiki/)
```

## Agent Boundary

`llm-wiki ingest` prepares the prompt for an external agent. It does not require WorkBuddy, direct API keys, or built-in model providers.

The CLI owns the vault contract and prompt generation. The user chooses the agent: Codex, Claude, Cursor, Gemini CLI, or another local/remote agent.

### Agent config

Edit `.llm-wiki/config.json` to record the intended external agent command.

For Codex:

```json
{
  "agent": {
    "command": "codex"
  }
}
```

For Claude:

```json
{
  "agent": {
    "command": "claude"
  }
}
```

If agent.command is set, `llm-wiki ingest` executes that command from the vault directory and sends the generated prompt on stdin. After the agent exits successfully, the CLI runs changed-scope lint and prints the lint summary. If lint has no errors, the CLI commits the vault-managed paths with a message like `ingest raw sources: raw/general/articles/foo.md`.

Every ingest run writes an audit folder under `.llm-wiki/runs/` with `run.json`, `prompt.md`, `stdout.txt`, and `stderr.txt`.

The automatic commit stages only `.llm-wiki/`, `AGENT*.md`, `schema/`, `raw/`, and `wiki/`. Files outside the vault-managed paths are left alone.

## Doctor

`llm-wiki doctor` checks the local vault environment and reports whether the setup is ready for normal operation.

```bash
llm-wiki doctor
llm-wiki doctor --json
```

It checks git repository presence, config validity, required vault directories, configured agent command availability, publish output writability, and search index freshness.

Built-in command shorthands:

- `"codex"` runs `codex --ask-for-approval never --sandbox workspace-write exec -`
- `"claude"` runs `claude --print`

Custom commands are executed as shell commands and must be non-interactive commands that read the prompt from stdin.

If agent.command is not set, `llm-wiki ingest` runs in dry-run mode: it prints a setup hint and the generated task prompt so you can paste it into your chosen agent manually.

The generated prompt asks the agent to load:

```text
wiki/hot.md
AGENT.md
wiki/index.md
AGENT-workflows.md
AGENT-schema.md
AGENT-writing.md
```

The ingest workflow is based on the original LLM Wiki rules: read the full raw document, decide domain, create a source page, update concept/entity pages, check cross-domain links, mark conflicts, update index/log/hot, and report the result.

The intended agent contract:

- read `raw/`
- do not modify `raw/`
- write or update `wiki/`
- preserve human editorial notes
- keep factual claims traceable to raw sources
- run `llm-wiki lint` after changes

## Development

Run tests:

```bash
npm test
```

Typecheck:

```bash
npm run typecheck
```

Build:

```bash
npm run build
```
