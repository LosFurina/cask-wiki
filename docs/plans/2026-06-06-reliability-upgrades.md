# Reliability Upgrades Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add `doctor`, ingest audit runs, stronger lint semantics, publish dry-run/clean, and query answers with citations while keeping the CLI local-first and auditable.

**Architecture:** Keep each feature in a small module with CLI glue in `src/cli.ts`. Use existing JSON/Markdown report patterns, no new runtime dependencies unless required. Implement with TDD: focused failing test, minimal code, focused pass, full verification.

**Tech Stack:** TypeScript, Node fs/promises, Vitest, existing `gray-matter`, `fast-glob`, and CLI result model.

### Task 1: Doctor Command

**Files:**
- Create: `src/doctor.ts`
- Modify: `src/cli.ts`
- Test: `tests/doctor.test.ts`
- Test: `tests/cli.test.ts`

**Steps:**
1. Write tests for `doctorVault(root)` returning checks for git repo, config file validity, vault structure, agent command presence, publish output writability, and search index status.
2. Run `npm test tests/doctor.test.ts` and verify failures reference missing `doctorVault`.
3. Implement `DoctorCheck`, `DoctorReport`, and `doctorVault`.
4. Add `llm-wiki doctor [path] [--json]` CLI support and help text.
5. Run focused tests, then full tests.

### Task 2: Ingest Audit Runs

**Files:**
- Create: `src/runs.ts`
- Modify: `src/cli.ts`
- Modify: `src/agent.ts` only if needed for exported result typing
- Test: `tests/runs.test.ts`
- Test: `tests/cli.test.ts`

**Steps:**
1. Write tests that executed ingest writes `.llm-wiki/runs/<timestamp>/run.json`, `prompt.md`, `stdout.txt`, and `stderr.txt`.
2. Verify RED with missing module/function.
3. Implement run directory creation and JSON summary containing raw targets, mode, lint counts, committed flag, and optional commit hash when available.
4. Wire ingest to save audit records for dry-run and executed paths.
5. Run focused tests and full tests.

### Task 3: Stronger Lint Semantics

**Files:**
- Modify: `src/lint.ts`
- Test: `tests/lint.test.ts`

**Steps:**
1. Write tests for semantic warnings: source page path/type mismatch, `published: true` with `visibility: private`, `updated` before `created`, empty body, and source domain mismatch.
2. Verify RED with expected missing diagnostic codes.
3. Add minimal semantic checks after `validateWikiPage`.
4. Keep existing changed-mode behavior: validate only changed wiki pages, but source-reference collection remains global for changed raw files.
5. Run focused tests and full tests.

### Task 4: Publish Dry-Run And Clean

**Files:**
- Modify: `src/publish.ts`
- Modify: `src/cli.ts`
- Test: `tests/publish.test.ts`
- Test: `tests/cli.test.ts`

**Steps:**
1. Write tests for `publishVault(root, out, { dryRun: true })` returning files that would be written without writing them.
2. Write tests for `{ clean: true }` removing stale exported wiki markdown not present in current publishable pages.
3. Verify RED.
4. Introduce `PublishOptions` and `PublishResult`.
5. Wire `llm-wiki publish --dry-run` and `llm-wiki publish --clean`.
6. Run focused tests and full tests.

### Task 5: Query Answers With Citations

**Files:**
- Create: `src/answer.ts`
- Modify: `src/query.ts` or `src/cli.ts`
- Test: `tests/answer.test.ts`
- Test: `tests/cli.test.ts`

**Steps:**
1. Write tests for deterministic local answer output using search results: answer text, cited wiki paths, and raw source citations from page frontmatter.
2. Verify RED.
3. Implement extractive answer generation without external LLM calls: choose top matching lines from top search results, include citations, and return JSON by default.
4. Wire `llm-wiki query <text> --answer`.
5. Run focused tests and full tests.

### Final Verification

Run:

```bash
npm run typecheck
npm test
npm run build
git status --short
```

Expected: typecheck/build pass, all tests pass, and git status contains only intended files plus any pre-existing user changes.
