# LLM Wiki — Agent Guide

You are working on the `karpathy-llm-wiki` CLI tool. Read this before making any changes.

## What This Is

A TypeScript CLI (`llm-wiki`) that creates and maintains a local-first LLM Wiki knowledge base. Turns raw markdown files into a structured Obsidian wiki with LLM assistance.

## Quick Start

```bash
npm install
npm run build
npm link
llm-wiki --help
```

## Test

```bash
npm test              # vitest run（124+ tests）
npm run typecheck     # tsc --noEmit
```

Always run `npm test` and `npm run typecheck` before opening a PR. All tests must pass.

## Key Architecture

```
src/
├── cli.ts           # Entry point, command dispatch
├── scaffold.ts      # Vault content generators (AGENT files, wiki pages)
├── search.ts        # Search engine (tokenizer + inverted index + TF-IDF)
├── agent.ts         # Agent integration (prompt generation + shell runner)
├── lint.ts          # Vault integrity checks + Markdown report
├── publish.ts       # Astro export
└── doctor.ts        # Vault diagnostics
```

See `docs/development/architecture.md` for full detail.

## Command Flow

- `init` → `init.ts` creates dirs → `scaffold.ts` generates content files
- `ingest` → detects git-changed raw files → `agent.ts` generates prompt → runs external LLM agent → `lint.ts` checks → `search.ts` rebuilds index → `git.ts` commits
- `query` → `search.ts` tokenizes query → loads inverted index → TF-IDF scores → returns JSON
- `lint` → `lint.ts` validates wiki pages → returns Markdown report
- `publish` → `publish.ts` filters public pages → rewrites wikilinks → writes Astro files

## Conventions

- **0 new dependencies**: the project intentionally has minimal deps (fast-glob, gray-matter, zod). Think hard before adding more.
- **Tests required**: every new module needs a test file. Use vitest.
- **Sequential ingest**: never make ingest parallel (race conditions on wiki pages).
- **Search index**: rebuilt after every ingest, checked before every query. Both paths are required.
- **WriteSafe**: scaffold writes with `flag: "wx"` to preserve human edits. Don't change this.
- **Chinese first**: docs and AGENT files are Chinese-first, English placeholders where applicable.
- **No permission popups**: CLI runs non-interactively. No confirmation prompts.

## Vault vs Project

There are two directories you might encounter:

- **Project root** (this directory): the CLI source code, `src/`, `tests/`
- **Vault**: a user's wiki directory created by `llm-wiki init`, has `raw/`, `wiki/`, `AGENT*.md`

The vault is NOT this directory. If someone asks you to modify their vault, `cd` to it first.

## Docs

- `docs/reference/commands.md` — full command reference
- `docs/development/search-engine.md` — search engine design
- `docs/guide/getting-started.md` — user guide

## Common Tasks

**Adding a new CLI command:** add handler to `runCli()` in `cli.ts`, implement logic in a new module, wire up tests.

**Modifying AGENT rules:** edit `scaffold.ts` generator functions, then rebuild: `npm run build`.

**Changing search behavior:** edit `src/search.ts`, test with `npm test`. The tokenizer handles mixed Chinese/English (unigram+bigram for CJK, word-level for Latin).

## Design Docs

Historical design documents are in `docs/designs/` and `docs/plans/`. Read them if you need context on why something was built a certain way.