# CLI Progress Output Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add structured CLI progress output so long-running `llm-wiki` commands show what phase they are in without turning the tool into a full-screen TUI.

**Architecture:** Add a small progress reporter abstraction and inject it through `runCli` options so tests can assert progress without relying on terminal side effects. Keep command results JSON-compatible when `--json` or machine-readable output is requested. Default interactive output uses concise phase lines; `--quiet` suppresses progress; `--verbose` allows more detailed command output later.

**Tech Stack:** TypeScript, Node.js, Vitest, existing CLI result model, no new runtime dependencies.

## Design

Use structured progress lines instead of a full TUI:

```text
[1/5] Discovering ingest targets...
[2/5] Preparing ingest prompt...
[3/5] Running agent: codex
      run: .llm-wiki/runs/2026-06-06T08-32-10-000Z
      still running... 30s elapsed
[4/5] Running changed-scope lint...
[5/5] Writing audit record and committing changes...
```

Progress belongs on `stderr`, not `stdout`, so JSON and normal command output remain parseable. In tests, expose progress through `CliOptions.progress?: ProgressReporter` rather than directly writing to process streams. The CLI `main()` can write progress to stderr for real executions.

Global flags:

```bash
--quiet      suppress progress lines
--verbose    show extra details when a command supports them
```

Initial command coverage:

- `ingest`: full phase progress and agent heartbeat.
- `publish`: scan/export/clean summary.
- `lint --full`: scan/check/report phases.
- `init`: creation summary.
- `doctor`: checklist-style progress.
- `query --answer`: search/index/read/cite phases.

## Task 1: Progress Reporter Abstraction

**Files:**
- Create: `src/progress.ts`
- Modify: `src/cli.ts`
- Test: `tests/progress.test.ts`

**Step 1: Write the failing test**

Create `tests/progress.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createBufferedProgressReporter } from "../src/progress.js";

describe("progress reporter", () => {
  it("buffers progress lines", () => {
    const progress = createBufferedProgressReporter();

    progress.step("Discovering ingest targets");
    progress.detail("raw/general/articles/a.md");

    expect(progress.lines).toEqual([
      "Discovering ingest targets",
      "  raw/general/articles/a.md"
    ]);
  });

  it("can be disabled", () => {
    const progress = createBufferedProgressReporter({ quiet: true });

    progress.step("hidden");

    expect(progress.lines).toEqual([]);
  });
});
```

**Step 2: Run test to verify it fails**

Run:

```bash
npm test tests/progress.test.ts
```

Expected: fails because `src/progress.ts` does not exist.

**Step 3: Implement minimal reporter**

Create `src/progress.ts`:

```ts
export interface ProgressReporter {
  step(message: string): void;
  detail(message: string): void;
}

export interface BufferedProgressReporter extends ProgressReporter {
  lines: string[];
}

export function createBufferedProgressReporter(options: { quiet?: boolean } = {}): BufferedProgressReporter {
  const lines: string[] = [];
  return {
    lines,
    step(message) {
      if (!options.quiet) lines.push(message);
    },
    detail(message) {
      if (!options.quiet) lines.push(`  ${message}`);
    }
  };
}

export const nullProgressReporter: ProgressReporter = {
  step() {},
  detail() {}
};
```

**Step 4: Run test to verify it passes**

Run:

```bash
npm test tests/progress.test.ts
```

Expected: PASS.

## Task 2: Wire Progress Through CLI Options

**Files:**
- Modify: `src/cli.ts`
- Test: `tests/cli.test.ts`

**Step 1: Write the failing test**

Add a test:

```ts
it("emits init progress when a reporter is provided", async () => {
  const root = await mkdtemp(join(tmpdir(), "llm-wiki-cli-"));
  const progress = createBufferedProgressReporter();

  const result = await runCli(["init"], { cwd: root, progress });

  expect(result.exitCode).toBe(0);
  expect(progress.lines).toContain("Initializing vault");
  expect(progress.lines).toContain("Writing scaffold files");
});
```

**Step 2: Run test to verify it fails**

Run:

```bash
npm test tests/cli.test.ts -- --testNamePattern "emits init progress"
```

Expected: fails because `CliOptions` has no `progress` and no progress is emitted.

**Step 3: Implement minimal wiring**

Modify `CliOptions`:

```ts
progress?: ProgressReporter;
quiet?: boolean;
verbose?: boolean;
```

Inside `runCli`:

```ts
const progress = options.progress ?? nullProgressReporter;
const quiet = rest.includes("--quiet");
```

Do not emit progress when `quiet` is true. Add `progress.step(...)` around `init`.

**Step 4: Run focused test**

Run:

```bash
npm test tests/cli.test.ts -- --testNamePattern "emits init progress"
```

Expected: PASS.

## Task 3: Ingest Progress And Heartbeat

**Files:**
- Modify: `src/cli.ts`
- Modify: `src/agent.ts`
- Modify: `src/runs.ts` if run directory needs to be created before agent execution
- Test: `tests/cli.test.ts`
- Test: `tests/agent.test.ts`

**Step 1: Write failing tests**

Add tests for:

- discovering ingest targets emits target count
- preparing prompt emits raw path
- executing agent emits configured command
- lint and commit phases emit progress
- missing raw emits a progress line plus friendly error

Example:

```ts
it("emits ingest progress while running the agent", async () => {
  const root = await mkdtemp(join(tmpdir(), "llm-wiki-cli-"));
  const progress = createBufferedProgressReporter();
  await runCli(["init"], { cwd: root });
  await writeFile(join(root, ".llm-wiki/config.json"), JSON.stringify({ agent: { command: "codex" } }), "utf8");
  await writeFile(join(root, "raw/general/articles/new.md"), "# Raw", "utf8");

  const runner: AgentRunner = {
    run: async () => ({ exitCode: 0, stdout: "agent ok", stderr: "" })
  };

  const result = await runCli(["ingest"], { cwd: root, agentRunner: runner, progress });

  expect(result.exitCode).toBe(0);
  expect(progress.lines).toContain("Discovering ingest targets");
  expect(progress.lines).toContain("Running agent: codex");
  expect(progress.lines).toContain("Running changed-scope lint");
});
```

**Step 2: Run tests to verify failure**

Run:

```bash
npm test tests/cli.test.ts -- --testNamePattern "ingest progress"
```

Expected: FAIL with missing progress lines.

**Step 3: Implement progress phases**

Add progress lines to the ingest branch:

```text
Discovering ingest targets
Preparing ingest tasks
Running agent: <command>
Running changed-scope lint
Rebuilding search index
Writing ingest audit run
Committing vault-managed changes
```

For dry-run:

```text
No agent command configured; printing prompt
Writing ingest audit run
```

**Step 4: Add heartbeat support**

If feasible without large refactor, add optional callbacks to `AgentRunner.run`:

```ts
onStart?(info: { command: string }): void;
onHeartbeat?(info: { elapsedMs: number }): void;
```

Use a timer in `ShellAgentRunner` every 30 seconds. In tests, keep this deterministic by testing the callback shape directly or with fake timers.

**Step 5: Run focused tests**

Run:

```bash
npm test tests/cli.test.ts tests/agent.test.ts
```

Expected: PASS.

## Task 4: Publish Progress

**Files:**
- Modify: `src/cli.ts`
- Modify: `src/publish.ts` only if counts need to be returned
- Test: `tests/cli.test.ts`
- Test: `tests/publish.test.ts`

**Step 1: Write failing test**

Add:

```ts
it("emits publish progress", async () => {
  const progress = createBufferedProgressReporter();
  // create vault, one public page, config.publish.out
  const result = await runCli(["publish"], { cwd: root, progress });

  expect(result.exitCode).toBe(0);
  expect(progress.lines).toContain("Scanning publishable wiki pages");
  expect(progress.lines).toContain("Writing Astro content");
});
```

**Step 2: Run focused test**

Run:

```bash
npm test tests/cli.test.ts -- --testNamePattern "publish progress"
```

Expected: FAIL.

**Step 3: Implement progress lines**

Add:

```text
Reading publish config
Scanning publishable wiki pages
Writing Astro content
Cleaning stale exports
```

For `--dry-run`, use:

```text
Previewing publish output
```

**Step 4: Run publish tests**

Run:

```bash
npm test tests/publish.test.ts tests/cli.test.ts
```

Expected: PASS.

## Task 5: Lint, Doctor, Query Answer Progress

**Files:**
- Modify: `src/cli.ts`
- Test: `tests/cli.test.ts`

**Step 1: Write failing tests**

Add one focused test per command:

```ts
it("emits full lint progress", ...)
it("emits doctor progress", ...)
it("emits query answer progress", ...)
```

Expected lines:

```text
Collecting changed files
Running changed-scope lint
Running full lint
Running doctor checks
Searching wiki pages
Building local answer
```

**Step 2: Run focused tests**

Run:

```bash
npm test tests/cli.test.ts -- --testNamePattern "progress"
```

Expected: FAIL for missing lines.

**Step 3: Implement progress lines**

Keep output concise. Do not emit progress for normal `query` unless `--answer` or index rebuild visibility is added later.

**Step 4: Run focused tests**

Run:

```bash
npm test tests/cli.test.ts -- --testNamePattern "progress"
```

Expected: PASS.

## Task 6: CLI Main Stderr Output

**Files:**
- Modify: `src/cli.ts`
- Test: `tests/cli.test.ts`

**Step 1: Write failing test for quiet parsing**

Add:

```ts
it("suppresses progress with --quiet", async () => {
  const progress = createBufferedProgressReporter();
  const result = await runCli(["init", "--quiet"], { cwd: root, progress });

  expect(result.exitCode).toBe(0);
  expect(progress.lines).toEqual([]);
});
```

**Step 2: Implement main progress writer**

In `main()`, create a reporter that writes to `process.stderr`:

```ts
const progress = createStreamProgressReporter(process.stderr, { quiet: process.argv.includes("--quiet") });
const result = await runCli(process.argv.slice(2), { progress });
```

`createStreamProgressReporter` should live in `src/progress.ts`.

**Step 3: Run CLI tests**

Run:

```bash
npm test tests/cli.test.ts tests/progress.test.ts
```

Expected: PASS.

## Task 7: README And Verification

**Files:**
- Modify: `README.md`
- Test: `tests/readme.test.ts`

**Step 1: Update README**

Document:

```bash
llm-wiki ingest --verbose
llm-wiki ingest --quiet
llm-wiki lint --full
llm-wiki publish --dry-run
```

Explain:

- progress goes to stderr
- JSON stdout stays parseable
- use `--quiet` for scripts
- use `--verbose` for debugging

**Step 2: Run final verification**

Run:

```bash
npm run typecheck
npm test
npm run build
git status --short
```

Expected: typecheck/build pass, all tests pass, and git status contains only intended changes.

