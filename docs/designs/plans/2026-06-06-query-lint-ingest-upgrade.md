# Query + Lint + Ingest 升级实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade query, lint, and ingest to match reference behavior — Agent-synthesized query answers, Markdown lint reports, and ingest confirmation step.

**Architecture:** Each feature is a self-contained change to existing modules. No new files needed.

**Tech Stack:** TypeScript

---

### Task 1: Lint — 添加 Markdown 报告格式化函数

**Files:**
- Modify: `src/lint.ts`

- [ ] **Step 1: Add `formatLintReport` function and diagnostic classification**

```typescript
// src/lint.ts — append

const p0Codes = new Set(["schema.invalid", "schema.source_count_mismatch", "source.missing"]);
const p1Codes = new Set(["related.missing", "wikilink.missing", "domain.wiki_missing"]);
const p2Codes = new Set(["raw.uningested"]);

function classifyDiagnostic(d: Diagnostic): "p0" | "p1" | "p2" {
  if (p0Codes.has(d.code)) return "p0";
  if (p1Codes.has(d.code)) return "p1";
  if (p2Codes.has(d.code)) return "p2";
  return d.severity === "error" ? "p0" : "p1";
}

function countByDomain(diagnostics: Diagnostic[], wikiFiles: string[]): string {
  // Simple domain extraction from paths
  const domainMap = new Map<string, { pages: Set<string>; errors: number; warnings: number }>();
  for (const wikiPath of wikiFiles) {
    const parts = wikiPath.split("/");
    if (parts.length >= 3 && parts[0] === "wiki") {
      const domain = parts[1];
      if (!domainMap.has(domain)) {
        domainMap.set(domain, { pages: new Set(), errors: 0, warnings: 0 });
      }
      domainMap.get(domain)!.pages.add(wikiPath);
    }
  }
  for (const d of diagnostics) {
    const parts = d.path.split("/");
    const domain = parts.length >= 2 ? parts[1] : "?";
    const entry = domainMap.get(domain) ?? domainMap.get("general");
    if (entry) {
      if (d.severity === "error") entry.errors++;
      else entry.warnings++;
    }
  }
  const rows = Array.from(domainMap.entries())
    .map(([id, data]) => `| ${id} | ${data.pages.size} | 0 | ${data.errors} | ${data.warnings} |`)
    .join("\n");
  return `| 域 | 页面数 | 来源数 | Errors | Warnings |\n|---|---|---|---|---|\n${rows}`;
}

export function formatLintReport(diagnostics: Diagnostic[], wikiFiles: string[]): string {
  const date = new Date().toISOString().slice(0, 10);
  const grouped = { p0: [] as Diagnostic[], p1: [] as Diagnostic[], p2: [] as Diagnostic[] };
  for (const d of diagnostics) {
    grouped[classifyDiagnostic(d)].push(d);
  }

  const sections = ["p0", "p1", "p2"] as const;
  const sectionLabels: Record<string, string> = {
    p0: "P0 — 数据完整性",
    p1: "P1 — 知识图谱健康",
    p2: "P2 — 内容质量",
  };

  const reportSections = sections.map((key) => {
    const items = grouped[key];
    const header = `## ${sectionLabels[key]} (${items.length} issues)`;
    if (items.length === 0) {
      return `${header}\n_无问题_`;
    }
    const bulletList = items
      .map((d) => {
        const icon = d.severity === "error" ? "❌" : "⚠️";
        return `- ${icon} \`${d.code}\`: ${d.message} (${d.path})`;
      })
      .join("\n");
    return `${header}\n${bulletList}`;
  });

  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length;

  return `# Wiki Lint Report — ${date}

## 域统计
${countByDomain(diagnostics, wikiFiles)}

${reportSections.join("\n\n")}

## Summary
- Errors: ${errors}
- Warnings: ${warnings}
`;
}
```

- [ ] **Step 2: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lint.ts
git -c commit.gpgsign=false commit -m "feat: add Markdown lint report formatter"
```

---

### Task 2: Lint — CLI 默认输出 Markdown，`--json` 保留 JSON

**Files:**
- Modify: `src/cli.ts`
- Modify: `tests/lint.test.ts`
- Modify: `tests/cli.test.ts`

- [ ] **Step 1: Update CLI lint handler**

In `src/cli.ts`, update the lint handler:

```typescript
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
```

Also add the import for `formatLintReport`.

- [ ] **Step 2: Update tests**

In `tests/lint.test.ts`, update tests that check stdout to expect Markdown format:

```typescript
// Instead of checking JSON structure, check Markdown sections
expect(result.stdout).toContain("# Wiki Lint Report");
expect(result.stdout).toContain("## P0 — 数据完整性");
```

In `tests/cli.test.ts`, update tests that call lint with `result.stdout` assertions.

The test "defaults lint to changed mode when the git worktree is dirty" currently checks:
```typescript
expect(result.stdout).toContain("raw.uningested");
expect(result.stdout).not.toContain("schema.invalid");
```

Update to match Markdown format:
```typescript
expect(result.stdout).toContain("raw.uningested");
expect(result.stdout).not.toContain("schema.invalid");
```
(These should still work since the diagnostic codes appear in the Markdown body.)

- [ ] **Step 3: Run tests**

```bash
npx vitest run tests/lint.test.ts tests/cli.test.ts 2>&1 | tail -20
```

Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add src/cli.ts tests/lint.test.ts tests/cli.test.ts
git -c commit.gpgsign=false commit -m "feat: switch lint default output to Markdown, keep --json"
```

---

### Task 3: Query — 添加 Agent 合成模式

**Files:**
- Modify: `src/query.ts`

- [ ] **Step 1: Add `agentSynthesizeQuery` function**

```typescript
// src/query.ts — append

export async function agentSynthesizeQuery(
  root: string,
  query: string,
  matches: QueryMatch[],
  runner: import("./agent.js").AgentRunner,
  command: string
): Promise<string> {
  const paths = matches.map((m) => m.path);
  const prompt = `You are answering a question using the local wiki knowledge base.

User question: """${query}"""

Related wiki pages found (read these to answer):
${paths.map((p) => `- \`${p}\``).join("\n")}

Rules:
1. Read each related page.
2. Synthesize a comprehensive answer. Use Chinese as primary language.
3. Cite sources inline using format: (来源: [[path/to/page.md]])
4. If your answer is a **comparison** of 2+ concepts/tools, suggest saving it as a comparison page.
5. If your answer synthesizes 3+ existing pages into an insight, suggest saving it as a map page.

Answer:`;

  const output = await runner.run({ command, prompt, cwd: root });
  return output.stdout;
}
```

- [ ] **Step 2: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/query.ts
git -c commit.gpgsign=false commit -m "feat: add Agent synthesis mode for queries"
```

---

### Task 4: Query — CLI 接入 Agent 模式

**Files:**
- Modify: `src/cli.ts`

- [ ] **Step 1: Update query handler in CLI**

```typescript
if (command === "query") {
    const [first, ...queryParts] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const root = queryParts.length > 0 ? first : cwd;
    const query = queryParts.length > 0 ? queryParts.join(" ") : first;

    if (!query) {
      return { exitCode: 1, stdout: "", stderr: "Usage: llm-wiki query <text>" };
    }

    const matches = await queryWiki(root, query);

    if (matches.length === 0) {
      return { exitCode: 0, stdout: JSON.stringify([], null, 2) + "\n", stderr: "" };
    }

    // Try Agent synthesis if configured
    const config = await readConfig(root);
    if (config.agent?.command && !asJson) {
      const runner = options.agentRunner ?? new ShellAgentRunner();
      const answer = await agentSynthesizeQuery(root, query, matches, runner, config.agent.command);
      return { exitCode: 0, stdout: answer, stderr: "" };
    }

    // Default: JSON search results
    return { exitCode: 0, stdout: `${JSON.stringify(matches, null, 2)}\n`, stderr: "" };
  }
```

Need to add imports:
```typescript
import { agentSynthesizeQuery } from "./query.js";
import { ShellAgentRunner, type AgentRunner } from "./agent.js";
```

- [ ] **Step 2: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Run tests**

```bash
npx vitest run tests/cli.test.ts 2>&1 | tail -20
```

Expected: query tests pass (they don't configure agent, so fall back to JSON).

- [ ] **Step 4: Commit**

```bash
git add src/cli.ts
git -c commit.gpgsign=false commit -m "feat: query uses Agent synthesis when agent.command configured"
```

---

### Task 5: Ingest — prompt 增加确认步骤

**Files:**
- Modify: `src/agent.ts`

- [ ] **Step 1: Modify ingest prompt to add confirmation step**

In `src/agent.ts`, find `prepareIngestTask` and update the prompt text.

Change:
```typescript
3. Extract 2-3 core takeaways and notable claims for your own working context. In normal automatic mode, do not stop for confirmation.
```

To:
```typescript
3. Extract 2-3 core takeaways and notable claims from the raw document.

3a. **Output the takeaways to the user in this format:**

\`\`\`
## 核心要点
- 要点1
- 要点2
- 要点3

## 值得关注的论断
- 论断1

## 判定的域
<domain>
\`\`\`

**Wait for user confirmation before continuing.**
The user may confirm, modify, or reject the takeaways.
Once confirmed, proceed with the rest of the workflow.
```

Also update the Final report section to include a confirmation note.

- [ ] **Step 2: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Run tests**

```bash
npx vitest run tests/agent.test.ts 2>&1 | tail -20
```

Expected: tests that check prompt content may need updating if they check for "do not stop for confirmation".

- [ ] **Step 4: Update tests if needed**

In `tests/agent.test.ts`, find any assertion that checks for "do not stop for confirmation" and update to match the new prompt text.

- [ ] **Step 5: Commit**

```bash
git add src/agent.ts tests/agent.test.ts
git -c commit.gpgsign=false commit -m "feat: add ingest confirmation step to agent prompt"
```

---

### Task 6: 全量测试 & 回归确认

**Files:**
- All test files

- [ ] **Step 1: Run full test suite**

```bash
npx vitest run 2>&1
```

Expected: all tests pass.

- [ ] **Step 2: If any tests fail, fix and re-run**

Common issues:
- Tests checking exact JSON output need updating for Markdown
- Tests checking prompt text need updating for new ingest workflow
- Query tests should fall back to JSON since no agent is configured

- [ ] **Step 3: Fix any issues and repeat until all pass**
