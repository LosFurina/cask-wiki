# 功能完善实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 cask-wiki 新增 ask/links/graph/orphans/stats/status/ingest --retry/diff/tags/sync 命令及 publish 增强（RSS/sitemap/站点搜索），分 4 批次交付。

**Architecture:** 抽取 `relations.ts` 作为图谱层单一数据源；`ask` 复用现有 agent runner 做 RAG；新增 `ingest-state.ts` 驱动 retry/status；publish 顺带瘦身复用 relations 并通过新 `feed.ts` 生成 RSS/sitemap/精简索引。所有命令遵循现有 `runCli` 分发 + `ProgressReporter` + `--json` 约定。

**Tech Stack:** TypeScript（ES2022）、vitest、fast-glob、gray-matter、zod。0 新依赖。

## Global Constraints

- 0 新依赖（保持 fast-glob / gray-matter / zod）。
- TypeScript（ES2022），`npm run typecheck` 必须通过。
- 每个新模块需有 vitest 测试文件。
- ingest 永远串行（含 `--retry`）。
- scaffold 用 `flag:"wx"` 不破坏人工编辑。
- 中文优先，CLI 非交互不弹确认。
- 复用现有模式：`runCli` 命令分发、`ProgressReporter`、`--json` 约定、`readConfig`、`getChangedFiles`。
- commit 一律用 `git -c commit.gpgsign=false`（本仓库要求签名但 CI 环境无密钥）。

## 项目接口速查（实现时参考）

- `runCli(args, options)` in `src/cli.ts`：`options` 含 `cwd`/`agentRunner`/`progress`/`quiet`/`verbose`，返回 `{ exitCode, stdout, stderr }`。
- `ProgressReporter` in `src/progress.ts`：`progress.step(msg)` / `progress.detail(msg)`。
- `readConfig(root)` in `src/config.ts` → `LlmWikiConfig`（含 `agent.command`、`publish.out`）。
- `search(root, query)` in `src/search.ts` → `SearchResult[]`（`{ path, title, snippet, score }`）。
- `validateWikiPage(markdown, path)` in `src/schema.ts` → `{ page?, body, diagnostics }`，`page` 含 schema 全字段。
- `wikiPageSchema` 必填字段：type/domain/title/created/updated/sources/source_count/related/tags/status/confidence/published/visibility。
- `slugFromWikiPath(path)` / `titleFromWikiPath(path)` in `src/slug.ts`。
- `ShellAgentRunner` / `resolveAgentInvocation(command)` / `AgentRunner` in `src/agent.ts`。
- `lintVault(root, { mode, changedFiles })` in `src/lint.ts`；`raw.uningested` 检测：聚合所有 wiki 页 sources，未被引用的 raw 触发 warning。
- `commitVaultManagedChanges(root, message)` in `src/git.ts`。
- `getChangedFiles(root)` / `getDeletedRawFiles(root)` / `isGitRepository(root)` / `ensureGitRepository(root)` in `src/git.ts`。
- `buildIndex(root)` / `saveIndex(root, index)` / `loadIndex(root)` in `src/search.ts`。
- `saveIngestRun(input)` in `src/runs.ts`。
- 管理页集合：`new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"])`（lint.ts、search.ts 各有一份，relations.ts 也将定义一份）。
- 测试风格：`mkdtemp` 建临时 vault，手写 frontmatter，直接调函数或 `runCli`。

---

# 批次 1：图谱层

## Task 1.1: 创建 `src/relations.ts` 模块

**Files:**
- Create: `src/relations.ts`
- Test: `tests/relations.test.ts`

**Interfaces:**
- Produces: `buildRelations(root: string): Promise<Relations>`，`Relations = { version: number; builtAt: number; pages: Record<string, RelationEntry> }`，`RelationEntry = { related: string[]; backlinks: string[]; sources: string[] }`。key = wiki 相对路径（如 `wiki/general/concepts/rag.md`）。排除管理页。

- [ ] **Step 1: 写失败测试**

`tests/relations.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRelations } from "../src/relations.js";

function page(title: string, opts: { related?: string[]; sources?: string[]; path: string }): string {
  const related = opts.related ?? [];
  const sources = opts.sources ?? [];
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources:
${sources.map((s) => `  - ${s}`).join("\n")}
source_count: ${sources.length}
related: [${related.map((r) => `"${r}"`).join(", ")}]
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
body
`;
}

describe("buildRelations", () => {
  it("computes related, backlinks, sources and excludes management pages", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-rel-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "wiki/general/maps"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "raw/general/articles/b.md"), "# b", "utf8");

    // tmux -> terminal (related), sources a
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"],
      sources: ["raw/general/articles/a.md"]
    }), "utf8");
    // terminal (no related), sources b
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md",
      sources: ["raw/general/articles/b.md"]
    }), "utf8");
    // management page should be excluded
    await mkdir(join(root, "wiki"), { recursive: true });
    await writeFile(join(root, "wiki/index.md"), "---\ntype: map\ndomain: [general]\ntitle: index\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# Index\n", "utf8");

    const rel = await buildRelations(root);

    expect(Object.keys(rel.pages).sort()).toEqual([
      "wiki/general/concepts/terminal.md",
      "wiki/general/concepts/tmux.md"
    ]);
    expect(rel.pages["wiki/general/concepts/tmux.md"].related).toEqual(["wiki/general/concepts/terminal.md"]);
    expect(rel.pages["wiki/general/concepts/tmux.md"].sources).toEqual(["raw/general/articles/a.md"]);
    expect(rel.pages["wiki/general/concepts/terminal.md"].backlinks).toEqual(["wiki/general/concepts/tmux.md"]);
    expect(rel.version).toBe(1);
    expect(rel.builtAt).toBeGreaterThan(0);
  });

  it("handles self-references and cycles without crashing", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-rel-cycle-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("a", {
      path: "wiki/general/concepts/a.md",
      related: ["wiki/general/concepts/b.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page("b", {
      path: "wiki/general/concepts/b.md",
      related: ["wiki/general/concepts/a.md"]
    }), "utf8");

    const rel = await buildRelations(root);
    expect(rel.pages["wiki/general/concepts/a.md"].backlinks).toEqual(["wiki/general/concepts/b.md"]);
    expect(rel.pages["wiki/general/concepts/b.md"].backlinks).toEqual(["wiki/general/concepts/a.md"]);
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/relations.test.ts`
Expected: FAIL — "Cannot find module '../src/relations.js'"

- [ ] **Step 3: 实现模块**

`src/relations.ts`:
```ts
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import matter from "gray-matter";

export interface RelationEntry {
  related: string[];
  backlinks: string[];
  sources: string[];
}

export interface Relations {
  version: number;
  builtAt: number;
  pages: Record<string, RelationEntry>;
}

const MANAGEMENT_PAGES = new Set([
  "wiki/index.md",
  "wiki/log.md",
  "wiki/hot.md",
  "wiki/maps/dashboard.md",
]);

async function findWikiFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relPath = dir ? dir + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        await walk(relPath);
      } else if (entry.isFile() && entry.name.endsWith(".md") && !MANAGEMENT_PAGES.has(relPath)) {
        files.push(relPath);
      }
    }
  }
  await walk("wiki");
  return files.sort();
}

export async function buildRelations(root: string): Promise<Relations> {
  const files = await findWikiFiles(root);
  const pages: Record<string, RelationEntry> = {};

  for (const file of files) {
    let parsed;
    try {
      parsed = matter(await readFile(join(root, file), "utf8"));
    } catch {
      continue;
    }
    const data = parsed.data ?? {};
    const related = Array.isArray(data.related) ? data.related.filter((x: unknown): x is string => typeof x === "string") : [];
    const sources = Array.isArray(data.sources) ? data.sources.filter((x: unknown): x is string => typeof x === "string") : [];
    pages[file] = { related, backlinks: [], sources };
  }

  for (const [path, entry] of Object.entries(pages)) {
    for (const target of entry.related) {
      if (pages[target] && !pages[target].backlinks.includes(path)) {
        pages[target].backlinks.push(path);
      }
    }
  }

  return {
    version: 1,
    builtAt: Date.now(),
    pages,
  };
}
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/relations.test.ts`
Expected: PASS（2 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/relations.ts tests/relations.test.ts
git -c commit.gpgsign=false commit -m "feat: add relations.ts module for backlinks/related/sources"
```

---

## Task 1.2: `cask links` 命令

**Files:**
- Create: `tests/links.test.ts`
- Modify: `src/cli.ts`（在 `query` 分支后新增 `links` 分支）
- Reference: `src/relations.ts`（Task 1.1）

**Interfaces:**
- Consumes: `buildRelations(root)` from Task 1.1.
- CLI: `cask links <page> [--json]`。`<page>` 接受 wiki 路径或 `[[wikilink]]`。

- [ ] **Step 1: 写失败测试**

`tests/links.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

function page(title: string, opts: { related?: string[]; sources?: string[]; path: string }): string {
  const related = opts.related ?? [];
  const sources = opts.sources ?? [];
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources:
${sources.map((s) => `  - ${s}`).join("\n")}
source_count: ${sources.length}
related: [${related.map((r) => `"${r}"`).join(", ")}]
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
body
`;
}

describe("cask links", () => {
  it("prints related, backlinks, sources for a page", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"],
      sources: ["raw/general/articles/a.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");

    const result = await runCli(["links", "wiki/general/concepts/tmux.md"], { cwd: root });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
    expect(result.stdout).toContain("wiki/general/concepts/terminal.md");
    expect(result.stdout).toContain("raw/general/articles/a.md");
  });

  it("accepts [[wikilink]] form", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-wl-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md"
    }), "utf8");
    const result = await runCli(["links", "[[wiki/general/concepts/tmux.md]]"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-json-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"],
      sources: ["raw/general/articles/a.md"]
    }), "utf8");
    const result = await runCli(["links", "wiki/general/concepts/tmux.md", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.related).toEqual(["wiki/general/concepts/terminal.md"]);
    expect(parsed.sources).toEqual(["raw/general/articles/a.md"]);
  });

  it("exits 1 when page not found", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-links-miss-"));
    const result = await runCli(["links", "wiki/general/concepts/missing.md"], { cwd: root });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("not found");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/links.test.ts`
Expected: FAIL — unknown command

- [ ] **Step 3: 在 cli.ts 加 links 分支**

在 `src/cli.ts` 的 `query` 分支之后、`reindex` 分支之前插入：

```ts
  if (command === "links") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    if (!first) {
      return { exitCode: 1, stdout: "", stderr: "Usage: cask links <page> [--json]" };
    }
    const { buildRelations } = await import("./relations.js");
    let pagePath = first.replace(/^\[\[/, "").replace(/\]\]$/, "");
    const relations = await buildRelations(root);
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
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/links.test.ts`
Expected: PASS（4 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/cli.ts tests/links.test.ts
git -c commit.gpgsign=false commit -m "feat: add cask links command"
```

---

## Task 1.3: `cask graph` 命令

**Files:**
- Create: `tests/graph.test.ts`
- Modify: `src/cli.ts`（`links` 分支后新增 `graph` 分支）
- Reference: `src/relations.ts`

**Interfaces:**
- CLI: `cask graph [--json] [--domain <id>]`。默认输出 mermaid `graph LR`；`--json` 输出 `{ nodes, edges, builtAt }`。节点 >200 截断。

- [ ] **Step 1: 写失败测试**

`tests/graph.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

function page(title: string, opts: { related?: string[]; domain?: string[]; path: string }): string {
  return `---
type: concept
domain: [${(opts.domain ?? ["general"]).join(", ")}]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources: []
source_count: 0
related: [${(opts.related ?? []).map((r) => `"${r}"`).join(", ")}]
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
`;
}

describe("cask graph", () => {
  it("outputs mermaid by default", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");
    const result = await runCli(["graph"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("graph LR");
    expect(result.stdout).toContain("tmux");
    expect(result.stdout).toContain("terminal");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-json-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");
    const result = await runCli(["graph", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.nodes.length).toBe(2);
    expect(parsed.edges).toContainEqual({ from: "wiki/general/concepts/tmux.md", to: "wiki/general/concepts/terminal.md" });
    expect(parsed.builtAt).toBeGreaterThan(0);
  });

  it("filters by --domain", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-graph-dom-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "wiki/work/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("a", {
      path: "wiki/general/concepts/a.md", domain: ["general"]
    }), "utf8");
    await writeFile(join(root, "wiki/work/concepts/b.md"), page("b", {
      path: "wiki/work/concepts/b.md", domain: ["work"]
    }), "utf8");
    const result = await runCli(["graph", "--domain", "work", "--json"], { cwd: root });
    const parsed = JSON.parse(result.stdout);
    expect(parsed.nodes.length).toBe(1);
    expect(parsed.nodes[0].path).toBe("wiki/work/concepts/b.md");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/graph.test.ts`
Expected: FAIL — unknown command

- [ ] **Step 3: 在 cli.ts 加 graph 分支**

在 `links` 分支后插入：

```ts
  if (command === "graph") {
    const asJson = rest.includes("--json");
    const domainFlagIndex = rest.indexOf("--domain");
    const domain = domainFlagIndex >= 0 ? rest[domainFlagIndex + 1] : undefined;
    const { buildRelations } = await import("./relations.js");
    const relations = await buildRelations(root);
    let entries = Object.entries(relations.pages);
    if (domain) {
      entries = entries.filter(([path]) => path.startsWith(`wiki/${domain}/`));
    }
    const nodeLimit = 200;
    const truncated = entries.length > nodeLimit;
    const used = truncated ? entries.slice(0, nodeLimit) : entries;
    const usedPaths = new Set(used.map(([p]) => p));
    if (asJson) {
      const nodes = used.map(([path, entry]) => {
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
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/graph.test.ts`
Expected: PASS（3 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/cli.ts tests/graph.test.ts
git -c commit.gpgsign=false commit -m "feat: add cask graph command (mermaid/json)"
```

---

## Task 1.4: `cask orphans` 命令

**Files:**
- Create: `tests/orphans.test.ts`
- Modify: `src/cli.ts`（`graph` 分支后新增 `orphans` 分支）
- Reference: `src/relations.ts`

**Interfaces:**
- CLI: `cask orphans [--json]`。输出无 backlinks 且非管理页的 wiki 页列表。

- [ ] **Step 1: 写失败测试**

`tests/orphans.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

function page(title: string, opts: { related?: string[]; path: string }): string {
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources: []
source_count: 0
related: [${(opts.related ?? []).map((r) => `"${r}"`).join(", ")}]
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
`;
}

describe("cask orphans", () => {
  it("lists pages with no backlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-orph-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    // tmux points to terminal -> terminal has a backlink, tmux is orphan
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", {
      path: "wiki/general/concepts/tmux.md",
      related: ["wiki/general/concepts/terminal.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/terminal.md"), page("terminal", {
      path: "wiki/general/concepts/terminal.md"
    }), "utf8");
    const result = await runCli(["orphans"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
    expect(result.stdout).not.toContain("wiki/general/concepts/terminal.md");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-orph-json-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/lonely.md"), page("lonely", {
      path: "wiki/general/concepts/lonely.md"
    }), "utf8");
    const result = await runCli(["orphans", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed).toContain("wiki/general/concepts/lonely.md");
  });

  it("says no orphans when all have backlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-orph-empty-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("a", {
      path: "wiki/general/concepts/a.md", related: ["wiki/general/concepts/b.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page("b", {
      path: "wiki/general/concepts/b.md", related: ["wiki/general/concepts/a.md"]
    }), "utf8");
    const result = await runCli(["orphans"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No orphan pages");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/orphans.test.ts`
Expected: FAIL — unknown command

- [ ] **Step 3: 在 cli.ts 加 orphans 分支**

在 `graph` 分支后插入：

```ts
  if (command === "orphans") {
    const asJson = rest.includes("--json");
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
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/orphans.test.ts`
Expected: PASS（3 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/cli.ts tests/orphans.test.ts
git -c commit.gpgsign=false commit -m "feat: add cask orphans command"
```

---

## Task 1.5: `publish.ts` 改用 relations.ts

**Files:**
- Modify: `src/publish.ts`（内部 backlinks 构建改用 `buildRelations`）
- Test: `tests/publish.test.ts`（回归保护，现有用例应全绿）

**Interfaces:**
- Consumes: `buildRelations(root)` from Task 1.1.

- [ ] **Step 1: 先跑现有 publish 测试确认基线绿**

Run: `npx vitest run tests/publish.test.ts`
Expected: PASS（记录当前通过数作为回归基线）

- [ ] **Step 2: 改造 publish.ts 的 relations 构建段**

在 `src/publish.ts` 顶部 import 处加：
```ts
import { buildRelations, type Relations } from "./relations.js";
```

删除本地 `interface Relations` 定义（第 13-15 行附近），改用从 relations.ts 导入的类型。

将 `publishVault` 中构建 relations 的整段（从 `const relations: Relations = { pages: {} };` 到 backlinks 循环结束，约第 71-86 行）替换为：
```ts
  const allRelations = await buildRelations(root);
  const relations: Relations = { version: 1, builtAt: allRelations.builtAt, pages: {} };
  for (const page of publishable) {
    const related = page.related.map((target) => slugByWikiPath.get(target) ?? slugFromWikiPath(target));
    const entry = allRelations.pages[page.wikiPath];
    relations.pages[page.slug] = {
      related,
      backlinks: (entry?.backlinks ?? [])
        .map((target) => slugByWikiPath.get(target) ?? slugFromWikiPath(target))
        .filter((slug) => relations.pages[slug]),
      sources: entry?.sources ?? [],
    };
  }
```

- [ ] **Step 3: 运行 publish 测试验证仍绿**

Run: `npx vitest run tests/publish.test.ts`
Expected: PASS（与 Step 1 基线相同数量）

- [ ] **Step 4: typecheck + 全量测试 + 提交**

```bash
npm run typecheck
npm test
git add src/publish.ts
git -c commit.gpgsign=false commit -m "refactor: publish uses relations.ts for backlinks"
```

---

## Task 1.6: 更新 `--help` 文本（批次 1 命令）

**Files:**
- Modify: `src/cli.ts`（`--help` 输出文本）

- [ ] **Step 1: 在 help 文本的 Commands 段补 links/graph/orphans**

在 `reindex` 行后、`publish` 行前插入：
```
  links <page> [--json]            Show related/backlinks/sources of a page
  graph [--json] [--domain <id>]   Output wiki graph (mermaid or JSON)
  orphans [--json]                 List wiki pages with no backlinks
```

- [ ] **Step 2: 验证 help 输出**

Run: `node dist/src/cli.js --help`（先 `npm run build`）或 `npx tsx src/cli.ts --help`
Expected: 输出含 links/graph/orphans 三行

- [ ] **Step 3: typecheck + 提交**

```bash
npm run typecheck
git add src/cli.ts
git -c commit.gpgsign=false commit -m "docs: add links/graph/orphans to help text"
```

---

# 批次 2：检索/问答层

## Task 2.1: 创建 `src/ask.ts` 模块（核心 RAG + prompt 生成）

**Files:**
- Create: `src/ask.ts`
- Test: `tests/ask.test.ts`

**Interfaces:**
- Consumes: `search(root, query)` from `src/search.ts`；`readConfig(root)`；`AgentRunner` / `ShellAgentRunner` from `src/agent.ts`；`validateWikiPage` from `src/schema.ts`；`slugFromWikiPath` from `src/slug.ts`。
- Produces:
  - `buildAskPrompt(query, contextPages): string`
  - `prepareAskTask(root, query): Promise<{ prompt: string; matches: SearchResult[] }>`
  - `runAsk(root, query, runner?): Promise<AskResult>`
  - `AskResult = { mode: "dry-run" | "executed"; prompt: string; answer: string; matches: SearchResult[] }`
  - `saveAskComparison(root, query, answer, matches): Promise<{ wikiPath: string }>`（给 `--save` 用，Task 2.2；返回创建的 wiki 相对路径）

- [ ] **Step 1: 写失败测试**

`tests/ask.test.ts`:
```ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildAskPrompt, prepareAskTask, runAsk, saveAskComparison } from "../src/ask.js";
import type { AgentRunner, AgentRunOutput } from "../src/agent.js";

function page(title: string, body: string, sources: string[]): string {
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources:
${sources.map((s) => `  - ${s}`).join("\n")}
source_count: ${sources.length}
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
${body}
`;
}

describe("buildAskPrompt", () => {
  it("includes the question and context with wiki paths", () => {
    const prompt = buildAskPrompt("tmux vs nohup", [
      { path: "wiki/general/concepts/tmux.md", title: "tmux", snippet: "terminal multiplexer", score: 1 },
      { path: "wiki/general/concepts/nohup.md", title: "nohup", snippet: "no hangup", score: 0.5 },
    ]);
    expect(prompt).toContain("tmux vs nohup");
    expect(prompt).toContain("wiki/general/concepts/tmux.md");
    expect(prompt).toContain("terminal multiplexer");
    expect(prompt.toLowerCase()).toContain("cite");
  });
});

describe("prepareAskTask", () => {
  it("returns top-k matches and a prompt", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-ask-prep-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer for shell", ["raw/general/articles/a.md"]), "utf8");
    const task = await prepareAskTask(root, "tmux");
    expect(task.matches.length).toBeGreaterThan(0);
    expect(task.matches[0].path).toBe("wiki/general/concepts/tmux.md");
    expect(task.prompt).toContain("tmux");
  });
});

describe("runAsk", () => {
  it("returns dry-run when no agent command configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-ask-dry-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const result = await runAsk(root, "tmux");
    expect(result.mode).toBe("dry-run");
    expect(result.prompt).toContain("tmux");
    expect(result.answer).toBe("");
  });

  it("executes agent and returns answer when configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-ask-run-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ agent: { command: "echo-agent" } }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const fakeRunner: AgentRunner = {
      async run(): Promise<AgentRunOutput> {
        return { exitCode: 0, stdout: "tmux is a multiplexer [wiki/general/concepts/tmux.md]", stderr: "" };
      }
    };
    const result = await runAsk(root, "tmux", fakeRunner);
    expect(result.mode).toBe("executed");
    expect(result.answer).toContain("multiplexer");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/ask.test.ts`
Expected: FAIL — cannot find module

- [ ] **Step 3: 实现 ask.ts**

`src/ask.ts`:
```ts
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { join, dirname } from "node:path";
import matter from "gray-matter";
import { search, type SearchResult } from "./search.js";
import { readConfig } from "./config.js";
import type { AgentRunner, AgentRunOutput } from "./agent.js";
import { validateWikiPage } from "./schema.js";
import { slugFromWikiPath } from "./slug.js";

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
  if (!config.agent?.command || !runner) {
    return { mode: "dry-run", prompt, answer: "", matches };
  }
  const output = await runner.run({
    command: config.agent.command,
    prompt,
    cwd: root,
  });
  return { mode: "executed", prompt, answer: output.stdout, matches, output };
}

function nowIso(): string {
  return new Date().toISOString();
}

function pickDomain(matches: SearchResult[], root: string): string {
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
  const domain = pickDomain(matches, root);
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

  const now = nowIso();
  const frontmatter = {
    type: "comparison",
    domain: [domain],
    title: query.length > 80 ? query.slice(0, 80) : query,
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
  return { wikiPath };
}
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/ask.test.ts`
Expected: PASS（4 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/ask.ts tests/ask.test.ts
git -c commit.gpgsign=false commit -m "feat: add ask.ts RAG module (prompt + runAsk + saveAskComparison)"
```

---

## Task 2.2: `cask ask` 命令（含 `--save` 反哺）

**Files:**
- Create: `tests/ask-cli.test.ts`
- Modify: `src/cli.ts`（`reindex` 分支后新增 `ask` 分支）
- Reference: `src/ask.ts`（Task 2.1）

**Interfaces:**
- CLI: `cask ask <text> [--save]`。默认输出 answer + 引用清单；`--save` 落 comparisons 页并走 lint→reindex→commit。
- Consumes: `runAsk` / `saveAskComparison` from Task 2.1；`lintVault` + `buildIndex`/`saveIndex` + `commitVaultManagedChanges`。

- [ ] **Step 1: 写失败测试**

`tests/ask-cli.test.ts`:
```ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli, type CliOptions } from "../src/cli.js";
import type { AgentRunner, AgentRunOutput } from "../src/agent.js";
import { ensureGitRepository } from "../src/git.js";

function page(title: string, body: string, sources: string[]): string {
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-22
updated: 2026-06-22
sources:
${sources.map((s) => `  - ${s}`).join("\n")}
source_count: ${sources.length}
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# ${title}
${body}
`;
}

const echoRunner: AgentRunner = {
  async run(): Promise<AgentRunOutput> {
    return { exitCode: 0, stdout: "tmux is a multiplexer [wiki/general/concepts/tmux.md]", stderr: "" };
  }
};

describe("cask ask", () => {
  it("dry-run prints prompt when no agent configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-dry-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const result = await runCli(["ask", "tmux"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No agent command configured");
    expect(result.stdout).toContain("tmux");
  });

  it("executes agent and prints answer with citations", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-run-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ agent: { command: "echo-agent" } }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", []), "utf8");
    const opts: CliOptions = { cwd: root, agentRunner: echoRunner };
    const result = await runCli(["ask", "tmux"], opts);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("multiplexer");
    expect(result.stdout).toContain("wiki/general/concepts/tmux.md");
  });

  it("--save writes a comparison page and commits", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-askcli-save-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({ agent: { command: "echo-agent" } }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), page("tmux", "terminal multiplexer", ["raw/general/articles/a.md"]), "utf8");
    await ensureGitRepository(root);
    const opts: CliOptions = { cwd: root, agentRunner: echoRunner };
    const result = await runCli(["ask", "tmux vs nohup", "--save"], opts);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Committed");
    // comparison page created
    const dir = join(root, "wiki", "general", "comparisons");
    const { readdir } = await import("node:fs/promises");
    const files = await readdir(dir);
    expect(files.length).toBe(1);
    const content = await readFile(join(dir, files[0]), "utf8");
    expect(content).toContain("type: comparison");
    expect(content).toContain("tags:");
    expect(content).toContain("ask-generated");
    expect(content).toContain("multiplexer");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/ask-cli.test.ts`
Expected: FAIL — unknown command

- [ ] **Step 3: 在 cli.ts 加 ask 分支**

在 `reindex` 分支后、`ingest` 分支前插入：

```ts
  if (command === "ask") {
    const [first, ...queryParts] = rest.filter((arg) => !arg.startsWith("--"));
    const save = rest.includes("--save");
    const root = queryParts.length > 0 ? first : cwd;
    const query = queryParts.length > 0 ? queryParts.join(" ") : first;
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
        exitCode: 0,
        stdout: `${result.answer}\n\nCitations:\n${citations}\n`,
        stderr: result.output.stderr
      };
    }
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
  }
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/ask-cli.test.ts`
Expected: PASS（3 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/cli.ts tests/ask-cli.test.ts
git -c commit.gpgsign=false commit -m "feat: add cask ask command with --save comparison"
```

---

## Task 2.3: 移除 `query --answer` 与 `src/answer.ts`

**Files:**
- Delete: `src/answer.ts`, `tests/answer.test.ts`
- Modify: `src/cli.ts`（移除 `query` 的 `--answer` 分支与 import）
- Modify: `tests/cli.test.ts`、`tests/readme.test.ts`（若有 `--answer` 断言则移除）

- [ ] **Step 1: 检索所有 --answer 引用**

Run: `rg -n "answer" src/ tests/ docs/ README.md` 记录所有引用点。

- [ ] **Step 2: 删除 answer.ts 与其测试**

```bash
git rm src/answer.ts tests/answer.test.ts
```

- [ ] **Step 3: 修改 cli.ts 移除 --answer**

在 `query` 分支中，删除：
- `const answer = rest.includes("--answer");`
- 整个 `if (answer) { ... answerWiki ... }` 块
- 顶部 `import { answerWiki } from "./answer.js";` 行（若有）

修改 `query` 分支开头为（去掉 `--answer` 解析）：
```ts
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
```

同时更新 `--help` 文本中 query 行，去掉 `--answer` 说明，改为：
```
  query [path] <text>                Search wiki pages by text (TF-IDF)
                                        Returns JSON with path, title, snippet, score.
```
并在 query 示例区移除 `--answer` 示例，新增 `ask` 示例：
```
  cask ask "RAG tradeoffs"
  cask ask "tmux vs nohup" --save
```

- [ ] **Step 4: 修改受影响测试**

检查 `tests/cli.test.ts`、`tests/readme.test.ts` 是否含 `--answer` / `answerWiki` 断言，若有则删除对应用例或断言。运行 `rg -n "answer" tests/` 确认无残留。

- [ ] **Step 5: 全量测试验证**

Run: `npm test`
Expected: PASS（answer.test.ts 已移除，其余全绿）

- [ ] **Step 6: typecheck + 提交**

```bash
npm run typecheck
git add -A
git -c commit.gpgsign=false commit -m "refactor: remove query --answer in favor of cask ask"
```

---

# 批次 3：度量与稳健性

## Task 3.1: 创建 `src/ingest-state.ts` 模块

**Files:**
- Create: `src/ingest-state.ts`
- Test: `tests/ingest-state.test.ts`

**Interfaces:**
- Produces:
  - `type IngestStatus = "pending" | "done" | "failed"`
  - `interface IngestStateItem { status: IngestStatus; updatedAt: number; runId?: string; error?: string }`
  - `interface IngestState { version: number; items: Record<string, IngestStateItem> }`
  - `readIngestState(root): Promise<IngestState>`
  - `writeIngestState(root, state): Promise<void>`
  - `setIngestStatus(root, rawPath, status, opts?): Promise<IngestState>`（opts: `{ runId?, error? }`）
  - `getFailedTargets(root): Promise<string[]>`（status !== "done"）

- [ ] **Step 1: 写失败测试**

`tests/ingest-state.test.ts`:
```ts
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readIngestState, setIngestStatus, getFailedTargets, writeIngestState } from "../src/ingest-state.js";

describe("ingest-state", () => {
  it("returns empty state when file missing", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-empty-"));
    const state = await readIngestState(root);
    expect(state.version).toBe(1);
    expect(state.items).toEqual({});
  });

  it("setIngestStatus persists and returns updated state", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-set-"));
    await setIngestStatus(root, "raw/a.md", "pending");
    await setIngestStatus(root, "raw/a.md", "done", { runId: "r1" });
    const state = await readIngestState(root);
    expect(state.items["raw/a.md"].status).toBe("done");
    expect(state.items["raw/a.md"].runId).toBe("r1");
  });

  it("getFailedTargets returns pending and failed, not done", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-failed-"));
    await setIngestStatus(root, "raw/done.md", "done");
    await setIngestStatus(root, "raw/pending.md", "pending");
    await setIngestStatus(root, "raw/failed.md", "failed", { error: "exit 1" });
    const failed = await getFailedTargets(root);
    expect(failed.sort()).toEqual(["raw/failed.md", "raw/pending.md"]);
  });

  it("preserves error field on failed", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-err-"));
    await setIngestStatus(root, "raw/x.md", "failed", { error: "boom" });
    const state = await readIngestState(root);
    expect(state.items["raw/x.md"].error).toBe("boom");
  });

  it("writeIngestState then readIngestState round-trips", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-rt-"));
    await writeIngestState(root, { version: 1, items: { "raw/y.md": { status: "pending", updatedAt: 123 } } });
    const state = await readIngestState(root);
    expect(state.items["raw/y.md"].updatedAt).toBe(123);
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/ingest-state.test.ts`
Expected: FAIL — cannot find module

- [ ] **Step 3: 实现 ingest-state.ts**

`src/ingest-state.ts`:
```ts
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export type IngestStatus = "pending" | "done" | "failed";

export interface IngestStateItem {
  status: IngestStatus;
  updatedAt: number;
  runId?: string;
  error?: string;
}

export interface IngestState {
  version: number;
  items: Record<string, IngestStateItem>;
}

const STATE_PATH = ".cask/ingest-state.json";

export async function readIngestState(root: string): Promise<IngestState> {
  try {
    const content = await readFile(join(root, STATE_PATH), "utf8");
    const parsed = JSON.parse(content) as IngestState;
    if (!parsed.items) return { version: 1, items: {} };
    return parsed;
  } catch {
    return { version: 1, items: {} };
  }
}

export async function writeIngestState(root: string, state: IngestState): Promise<void> {
  await mkdir(join(root, ".cask"), { recursive: true });
  await writeFile(join(root, STATE_PATH), JSON.stringify(state, null, 2), "utf8");
}

export async function setIngestStatus(
  root: string,
  rawPath: string,
  status: IngestStatus,
  opts: { runId?: string; error?: string } = {}
): Promise<IngestState> {
  const state = await readIngestState(root);
  state.items[rawPath] = {
    status,
    updatedAt: Date.now(),
    ...(opts.runId !== undefined ? { runId: opts.runId } : {}),
    ...(opts.error !== undefined ? { error: opts.error } : {}),
  };
  await writeIngestState(root, state);
  return state;
}

export async function getFailedTargets(root: string): Promise<string[]> {
  const state = await readIngestState(root);
  return Object.entries(state.items)
    .filter(([, item]) => item.status !== "done")
    .map(([path]) => path)
    .sort();
}
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/ingest-state.test.ts`
Expected: PASS（5 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/ingest-state.ts tests/ingest-state.test.ts
git -c commit.gpgsign=false commit -m "feat: add ingest-state.ts for per-file ingest status tracking"
```

---

## Task 3.2: `ingest` 流程联动状态 + `--retry`

**Files:**
- Modify: `src/cli.ts`（`ingest` 分支：循环内加状态更新；解析 `--retry`；目标来源切换）
- Modify: `tests/cli.test.ts`（补 `--retry` 用例 + 状态断言）

**Interfaces:**
- Consumes: `setIngestStatus` / `getFailedTargets` from Task 3.1。

- [ ] **Step 1: 写失败测试**

在 `tests/cli.test.ts` 顶部 import 区补：
```ts
import { readIngestState } from "../src/ingest-state.js";
```

在文件末尾补：
```ts
describe("cask ingest --retry", () => {
  it("retries only failed targets and ignores new git-changed raw files", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-retry-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    // 两个 raw 文件
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "raw/general/articles/b.md"), "# b", "utf8");

    // 首次 ingest：agent 全部失败
    const failRunner: AgentRunner = {
      run: async () => ({ exitCode: 1, stdout: "", stderr: "agent failed" })
    };
    await runCli(["ingest"], { cwd: root, agentRunner: failRunner });
    const state1 = await readIngestState(root);
    expect(state1.items["raw/general/articles/a.md"].status).toBe("failed");
    expect(state1.items["raw/general/articles/b.md"].status).toBe("failed");

    // 再加一个新 raw（不应被 --retry 处理）
    await writeFile(join(root, "raw/general/articles/c.md"), "# c", "utf8");

    // --retry：记录调用，验证只处理 a/b 不处理 c
    const calls: string[] = [];
    const okRunner: AgentRunner = {
      run: async (input) => {
        calls.push(input.prompt);
        return { exitCode: 0, stdout: "ok", stderr: "" };
      }
    };
    const result = await runCli(["ingest", "--retry"], { cwd: root, agentRunner: okRunner });

    expect(result.exitCode).toBe(0);
    expect(calls).toHaveLength(2);  // 只重试 a、b，不含 c
    expect(calls.some((p) => p.includes("raw/general/articles/a.md"))).toBe(true);
    expect(calls.some((p) => p.includes("raw/general/articles/b.md"))).toBe(true);
    expect(calls.some((p) => p.includes("raw/general/articles/c.md"))).toBe(false);
    // 重试成功后状态变 done
    const state2 = await readIngestState(root);
    expect(state2.items["raw/general/articles/a.md"].status).toBe("done");
    expect(state2.items["raw/general/articles/b.md"].status).toBe("done");
  });

  it("--retry with no failed targets is a no-op", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-cli-retry-empty-"));
    await runCli(["init"], { cwd: root });
    await writeFile(join(root, ".cask/config.json"), JSON.stringify({
      agent: { command: "codex" }
    }), "utf8");
    const result = await runCli(["ingest", "--retry"], {
      cwd: root,
      agentRunner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) }
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No changed raw markdown files to ingest.");
  });
});
```

注：第二个用例验证无 failed 目标时 --retry 走“无目标”分支（`rawTargets` 为空 → 与现有 `rawTargets.length === 0 && deletedTargets.length === 0` 分支一致，输出不变）。

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/cli.test.ts -t "retry"`
Expected: FAIL（--retry 未实现，行为同普通 ingest 或 unknown）

- [ ] **Step 3: 修改 cli.ts ingest 分支**

在 `ingest` 分支开头，解析 retry 并切换目标来源。将现有：
```ts
    const [first, second] = rest;
    const root = second ? first : cwd;
    const explicitRawPath = second ?? first;
    const rawTargets = explicitRawPath
      ? [explicitRawPath]
      : discoverRawIngestTargets(await getChangedFiles(root));
    const deletedTargets = explicitRawPath ? [] : await getDeletedRawFiles(root);
```
改为：
```ts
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
```

顶部 import 补：
```ts
import { setIngestStatus, getFailedTargets } from "./ingest-state.js";
```

在串行循环里包状态更新。将现有：
```ts
    for (const rawPath of rawTargets) {
      try {
        progress.detail(rawPath);
        if (ingestConfig.agent?.command) {
          progress.step(`Running agent: ${ingestConfig.agent.command}`);
        }
        results.push(await runIngestTask(root, rawPath, runner));
      } catch (error) {
        ...
      }
    }
```
改为：
```ts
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
```

删除场景循环（`for (const rawPath of deletedTargets)`）里，在 `runner.run` 成功后补 `await setIngestStatus(root, rawPath, "done")`（删除是清理操作，成功即 done）。

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/cli.test.ts`
Expected: PASS（含新 retry 用例 + 现有用例，注意现有 ingest 用例可能需补状态无关断言，不应破坏）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/cli.ts tests/cli.test.ts
git -c commit.gpgsign=false commit -m "feat: ingest tracks per-file state and supports --retry"
```

---

## Task 3.3: 创建 `src/status.ts` 模块 + `cask status` 命令

**Files:**
- Create: `src/status.ts`, `tests/status.test.ts`
- Modify: `src/cli.ts`（新增 `status` 分支）

**Interfaces:**
- Produces: `collectStatus(root): Promise<StatusReport>`
  - `StatusReport = { failedItems: { path: string; status: string; updatedAt: number; error?: string }[]; uningestedRaw: string[]; allCaughtUp: boolean }`
- Consumes: `readIngestState` from Task 3.1；`getChangedFiles` from git.ts；lint 的 uningested 检测逻辑（聚合 wiki sources，未被引用的 raw）。

- [ ] **Step 1: 写失败测试**

`tests/status.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectStatus } from "../src/status.js";
import { setIngestStatus } from "../src/ingest-state.js";

describe("collectStatus", () => {
  it("reports failed/pending items and uningested raw", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-status-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "raw/general/articles/b.md"), "# b", "utf8");
    // b is ingested (referenced), a is not
    await writeFile(join(root, "wiki/general/concepts/b.md"), `---
type: concept
domain: [general]
title: "b"
created: 2026-06-22
updated: 2026-06-22
sources:
  - raw/general/articles/b.md
source_count: 1
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# b
`, "utf8");
    await setIngestStatus(root, "raw/general/articles/c.md", "failed", { error: "exit 1" });

    const report = await collectStatus(root);
    expect(report.failedItems.map((i) => i.path)).toContain("raw/general/articles/c.md");
    expect(report.uningestedRaw).toContain("raw/general/articles/a.md");
    expect(report.allCaughtUp).toBe(false);
  });

  it("allCaughtUp when nothing failed and all raw ingested", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-status-ok-"));
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/a.md"), "# a", "utf8");
    await writeFile(join(root, "wiki/general/concepts/a.md"), `---
type: concept
domain: [general]
title: "a"
created: 2026-06-22
updated: 2026-06-22
sources:
  - raw/general/articles/a.md
source_count: 1
related: []
tags: []
status: active
confidence: medium
published: false
visibility: private
---
# a
`, "utf8");
    const report = await collectStatus(root);
    expect(report.allCaughtUp).toBe(true);
    expect(report.failedItems).toEqual([]);
    expect(report.uningestedRaw).toEqual([]);
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/status.test.ts`
Expected: FAIL — cannot find module

- [ ] **Step 3: 实现 status.ts**

`src/status.ts`:
```ts
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";
import { readIngestState, type IngestStateItem } from "./ingest-state.js";

export interface StatusFailedItem {
  path: string;
  status: string;
  updatedAt: number;
  error?: string;
}

export interface StatusReport {
  failedItems: StatusFailedItem[];
  uningestedRaw: string[];
  allCaughtUp: boolean;
}

export async function collectStatus(root: string): Promise<StatusReport> {
  const state = await readIngestState(root);
  const failedItems: StatusFailedItem[] = Object.entries(state.items)
    .filter(([, item]) => item.status !== "done")
    .map(([path, item]) => ({
      path,
      status: item.status,
      updatedAt: item.updatedAt,
      ...(item.error ? { error: item.error } : {}),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const rawFiles = await fg("raw/**/*.md", { cwd: root, onlyFiles: true });
  const referencedSources = new Set<string>();
  const wikiFiles = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"]);
  for (const wikiPath of wikiFiles) {
    if (managementPages.has(wikiPath)) continue;
    try {
      const parsed = matter(await readFile(join(root, wikiPath), "utf8"));
      if (Array.isArray(parsed.data.sources)) {
        for (const s of parsed.data.sources) {
          if (typeof s === "string") referencedSources.add(s);
        }
      }
    } catch { /* skip */ }
  }
  const uningestedRaw = rawFiles.filter((p) => !referencedSources.has(p)).sort();

  const allCaughtUp = failedItems.length === 0 && uningestedRaw.length === 0;
  return { failedItems, uningestedRaw, allCaughtUp };
}
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/status.test.ts`
Expected: PASS（2 tests）

- [ ] **Step 5: 在 cli.ts 加 status 分支**

在 `orphans` 分支后插入：
```ts
  if (command === "status") {
    const asJson = rest.includes("--json");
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
```

- [ ] **Step 6: 运行测试 + typecheck + 提交**

Run: `npx vitest run tests/status.test.ts`（PASS）
```bash
npm run typecheck
git add src/status.ts tests/status.test.ts src/cli.ts
git -c commit.gpgsign=false commit -m "feat: add cask status command"
```

---

## Task 3.4: 创建 `src/stats.ts` 模块 + `cask stats` 命令

**Files:**
- Create: `src/stats.ts`, `tests/stats.test.ts`
- Modify: `src/cli.ts`（新增 `stats` 分支）

**Interfaces:**
- Produces: `collectStats(root): Promise<StatsReport>`
  - `StatsReport = { pages: number; byType: Record<string, number>; byDomain: Record<string, number>; byStatus: Record<string, number>; topTags: { tag: string; count: number }[]; stalePages: string[]; ingestActivity: { runs: number; filesIngested: number; failed: number }; indexDocs: number; indexBuiltAt: number }`
- Consumes: `loadIndex` from search.ts；遍历 `.cask/runs/`。

- [ ] **Step 1: 写失败测试**

`tests/stats.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectStats } from "../src/stats.js";

function page(type: string, title: string, opts: { domain?: string; tags?: string[]; status?: string; updated?: string; path: string }): string {
  return `---
type: ${type}
domain: [${opts.domain ?? "general"}]
title: "${title}"
created: 2026-06-01
updated: ${opts.updated ?? "2026-06-22"}
sources: []
source_count: 0
related: []
tags: [${(opts.tags ?? []).map((t) => `"${t}"`).join(", ")}]
status: ${opts.status ?? "active"}
confidence: medium
published: false
visibility: private
---
# ${title}
`;
}

describe("collectStats", () => {
  it("counts pages by type/domain/status and aggregates tags", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-stats-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await mkdir(join(root, "wiki/general/entities"), { recursive: true });
    await mkdir(join(root, "wiki/work/concepts"), { recursive: true });
    await mkdir(join(root, ".cask"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page("concept", "a", { path: "wiki/general/concepts/a.md", tags: ["shell", "tmux"] }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page("concept", "b", { path: "wiki/general/concepts/b.md", tags: ["shell"], status: "stub" }), "utf8");
    await writeFile(join(root, "wiki/general/entities/c.md"), page("entity", "c", { path: "wiki/general/entities/c.md", tags: ["tmux"] }), "utf8");
    await writeFile(join(root, "wiki/work/concepts/d.md"), page("concept", "d", { path: "wiki/work/concepts/d.md", domain: "work", tags: [] }), "utf8");

    const stats = await collectStats(root);
    expect(stats.pages).toBe(4);
    expect(stats.byType.concept).toBe(3);
    expect(stats.byType.entity).toBe(1);
    expect(stats.byDomain.general).toBe(3);
    expect(stats.byDomain.work).toBe(1);
    expect(stats.byStatus.active).toBe(3);
    expect(stats.byStatus.stub).toBe(1);
    expect(stats.topTags.find((t) => t.tag === "shell")?.count).toBe(2);
  });

  it("counts stale pages older than 30 days", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-stats-stale-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    const oldDate = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
    await writeFile(join(root, "wiki/general/concepts/old.md"), page("concept", "old", { path: "wiki/general/concepts/old.md", updated: oldDate }), "utf8");
    const stats = await collectStats(root);
    expect(stats.stalePages).toContain("wiki/general/concepts/old.md");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/stats.test.ts`
Expected: FAIL — cannot find module

- [ ] **Step 3: 实现 stats.ts**

`src/stats.ts`:
```ts
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";
import { loadIndex } from "./search.js";
import { readIngestState } from "./ingest-state.js";

const STALE_DAYS = 30;
const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"]);

export interface StatsReport {
  pages: number;
  byType: Record<string, number>;
  byDomain: Record<string, number>;
  byStatus: Record<string, number>;
  topTags: { tag: string; count: number }[];
  stalePages: string[];
  ingestActivity: { runs: number; filesIngested: number; failed: number };
  indexDocs: number;
  indexBuiltAt: number;
}

async function countRuns(root: string): Promise<{ runs: number; filesIngested: number }> {
  const runsDir = join(root, ".cask", "runs");
  let runs = 0;
  let filesIngested = 0;
  try {
    const entries = await readdir(runsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      runs++;
      try {
        const run = JSON.parse(await readFile(join(runsDir, entry.name, "run.json"), "utf8"));
        if (Array.isArray(run.rawTargets)) filesIngested += run.rawTargets.length;
      } catch { /* skip */ }
    }
  } catch { /* no runs */ }
  return { runs, filesIngested };
}

export async function collectStats(root: string): Promise<StatsReport> {
  const files = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const byType: Record<string, number> = {};
  const byDomain: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  const tagCounts = new Map<string, number>();
  const stalePages: string[] = [];
  const staleMs = STALE_DAYS * 86400000;
  let pages = 0;

  for (const wikiPath of files) {
    if (managementPages.has(wikiPath)) continue;
    let parsed;
    try {
      parsed = matter(await readFile(join(root, wikiPath), "utf8"));
    } catch { continue; }
    const data = parsed.data ?? {};
    pages++;
    const type = typeof data.type === "string" ? data.type : "unknown";
    byType[type] = (byType[type] ?? 0) + 1;
    if (Array.isArray(data.domain)) {
      for (const d of data.domain) {
        if (typeof d === "string") byDomain[d] = (byDomain[d] ?? 0) + 1;
      }
    }
    const status = typeof data.status === "string" ? data.status : "unknown";
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    if (Array.isArray(data.tags)) {
      for (const t of data.tags) {
        if (typeof t === "string") tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
      }
    }
    if (typeof data.updated === "string") {
      const t = new Date(data.updated).getTime();
      if (!Number.isNaN(t) && Date.now() - t > staleMs) stalePages.push(wikiPath);
    }
  }

  const topTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const index = await loadIndex(root);
  const runsMeta = await countRuns(root);
  const ingestState = await readIngestState(root);
  const failed = Object.values(ingestState.items).filter((i) => i.status === "failed").length;
  const ingestActivity = { runs: runsMeta.runs, filesIngested: runsMeta.filesIngested, failed };

  return {
    pages,
    byType,
    byDomain,
    byStatus,
    topTags,
    stalePages: stalePages.sort(),
    ingestActivity,
    indexDocs: index?.totalDocs ?? 0,
    indexBuiltAt: index?.builtAt ?? 0,
  };
}
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/stats.test.ts`
Expected: PASS（2 tests）

- [ ] **Step 5: 在 cli.ts 加 stats 分支**

在 `status` 分支后插入：
```ts
  if (command === "stats") {
    const asJson = rest.includes("--json");
    const { collectStats } = await import("./stats.js");
    const stats = await collectStats(root);
    if (asJson) {
      return { exitCode: 0, stdout: `${JSON.stringify(stats, null, 2)}\n`, stderr: "" };
    }
    const lines: string[] = [];
    lines.push(`Pages: ${stats.pages} (${Object.entries(stats.byType).map(([t, c]) => `${t} ${c}`).join(", ") || "none"})`);
    lines.push(`Domains: ${Object.entries(stats.byDomain).map(([d, c]) => `${d} (${c})`).join(", ") || "none"}`);
    lines.push(`Status: ${Object.entries(stats.byStatus).map(([s, c]) => `${s} ${c}`).join(" | ")}`);
    lines.push(`Tags top: ${stats.topTags.map((t) => `${t.tag}(${t.count})`).join(", ") || "none"}`);
    lines.push(`Stale (not updated in ${30}d): ${stats.stalePages.length} pages`);
    lines.push(`Ingest activity: ${stats.ingestActivity.runs} runs, ${stats.ingestActivity.filesIngested} files ingested`);
    lines.push(`Index: ${stats.indexDocs} docs, built ${stats.indexBuiltAt ? new Date(stats.indexBuiltAt).toISOString().slice(0, 16) : "never"}`);
    return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  }
```

- [ ] **Step 6: 运行测试 + typecheck + 提交**

Run: `npx vitest run tests/stats.test.ts`（PASS）
```bash
npm run typecheck
git add src/stats.ts tests/stats.test.ts src/cli.ts
git -c commit.gpgsign=false commit -m "feat: add cask stats command"
```

---

## Task 3.5: 更新 `--help` 文本（批次 3 命令）

**Files:**
- Modify: `src/cli.ts`

- [ ] **Step 1: 在 help 补 status/stats，并在 ingest 行加 `--retry` 说明**

在 `orphans` 行后插入：
```
  status [path] [--json]           Show ingest queue and uningested raw files
  stats [path] [--json]            Show vault size, distribution, and health
```
修改 ingest 行，追加 `--retry`：
```
  ingest [path] [file] [--retry]   Prepare ingest task for changed raw files
                                        --retry: re-run only failed/pending targets
```

- [ ] **Step 2: 验证 + 提交**

```bash
npm run typecheck
npx tsx src/cli.ts --help
git add src/cli.ts
git -c commit.gpgsign=false commit -m "docs: add status/stats and --retry to help text"
```

---

# 批次 4：杂项与发布增强

## Task 4.1: `cask diff` 命令

**Files:**
- Modify: `src/git.ts`（新增 `getPageHistory`）
- Create: `tests/diff.test.ts`
- Modify: `src/cli.ts`（新增 `diff` 分支）

**Interfaces:**
- Produces (git.ts): `getPageHistory(root, path, limit?): Promise<{ hash: string; date: string; subject: string }[]>`
- CLI: `cask diff <page> [--full] [--json]`。`<page>` 接受 wiki 路径或 `[[wikilink]]`。

- [ ] **Step 1: 写失败测试**

`tests/diff.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { ensureGitRepository, commitVaultManagedChanges } from "../src/git.js";

describe("cask diff", () => {
  it("shows commit history for a wiki page", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-diff-"));
    await ensureGitRepository(root);
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), "---\ntype: concept\ndomain: [general]\ntitle: tmux\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# tmux\nv1\n", "utf8");
    await commitVaultManagedChanges(root, "first");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), "---\ntype: concept\ndomain: [general]\ntitle: tmux\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# tmux\nv2\n", "utf8");
    await commitVaultManagedChanges(root, "second");

    const result = await runCli(["diff", "wiki/general/concepts/tmux.md"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("first");
    expect(result.stdout).toContain("second");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-diff-json-"));
    await ensureGitRepository(root);
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/x.md"), "---\ntype: concept\ndomain: [general]\ntitle: x\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# x\n", "utf8");
    await commitVaultManagedChanges(root, "only");
    const result = await runCli(["diff", "wiki/general/concepts/x.md", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.commits.length).toBe(1);
    expect(parsed.commits[0].subject).toBe("only");
    expect(typeof parsed.commits[0].hash).toBe("string");
  });

  it("exits 1 when page not found in history", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-diff-miss-"));
    await ensureGitRepository(root);
    const result = await runCli(["diff", "wiki/general/concepts/missing.md"], { cwd: root });
    expect(result.exitCode).toBe(1);
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/diff.test.ts`
Expected: FAIL — unknown command / getPageHistory missing

- [ ] **Step 3: 在 git.ts 加 getPageHistory**

在 `src/git.ts` 末尾追加：
```ts
export interface PageCommit {
  hash: string;
  date: string;
  subject: string;
}

export async function getPageHistory(root: string, path: string, limit = 10): Promise<PageCommit[]> {
  try {
    const { stdout } = await execFileAsync("git", [
      "log", `-${limit}`, "--pretty=format:%H|%cI|%s", "--", path
    ], { cwd: root, encoding: "utf8" });
    return stdout.split("\n").filter(Boolean).map((line) => {
      const [hash, date, ...rest] = line.split("|");
      return { hash, date, subject: rest.join("|") };
    });
  } catch {
    return [];
  }
}
```

- [ ] **Step 4: 在 cli.ts 加 diff 分支**

在 `stats` 分支后插入：
```ts
  if (command === "diff") {
    const [first] = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const full = rest.includes("--full");
    if (!first) {
      return { exitCode: 1, stdout: "", stderr: "Usage: cask diff <page> [--full] [--json]" };
    }
    const pagePath = first.replace(/^\[\[/, "").replace(/\]\]$/, "");
    const { getPageHistory } = await import("./git.js");
    const commits = await getPageHistory(root, pagePath, full ? 50 : 5);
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
        const patch = execFileSync("git", ["log", "-p", `-${commits.length}`, "--", pagePath], { cwd: root, encoding: "utf8" });
        lines.push("", patch);
      } catch { /* skip patch */ }
    }
    return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
  }
```

- [ ] **Step 5: 运行测试验证通过**

Run: `npx vitest run tests/diff.test.ts`
Expected: PASS（3 tests）

- [ ] **Step 6: typecheck + 提交**

```bash
npm run typecheck
git add src/git.ts src/cli.ts tests/diff.test.ts
git -c commit.gpgsign=false commit -m "feat: add cask diff command"
```

---

## Task 4.2: `cask tags` 命令

**Files:**
- Create: `src/tags.ts`, `tests/tags.test.ts`
- Modify: `src/cli.ts`（新增 `tags` 分支）

**Interfaces:**
- Produces: `collectTags(root): Promise<{ tag: string; count: number; pages: string[] }[]>`
- CLI: `cask tags [name] [--json]`。无参数列出全部 tag 频次；有参数列出含该 tag 的页面。

- [ ] **Step 1: 写失败测试**

`tests/tags.test.ts`:
```ts
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectTags } from "../src/tags.js";

function page(tags: string[], path: string): string {
  return `---
type: concept
domain: [general]
title: "${path}"
created: 2026-06-22
updated: 2026-06-22
sources: []
source_count: 0
related: []
tags: [${tags.map((t) => `"${t}"`).join(", ")}]
status: active
confidence: medium
published: false
visibility: private
---
# ${path}
`;
}

describe("collectTags", () => {
  it("aggregates tags with counts and pages", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-tags-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/a.md"), page(["shell", "tmux"], "a"), "utf8");
    await writeFile(join(root, "wiki/general/concepts/b.md"), page(["shell"], "b"), "utf8");
    const tags = await collectTags(root);
    const shell = tags.find((t) => t.tag === "shell");
    expect(shell?.count).toBe(2);
    expect(shell?.pages.sort()).toEqual(["wiki/general/concepts/a.md", "wiki/general/concepts/b.md"]);
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/tags.test.ts`
Expected: FAIL — cannot find module

- [ ] **Step 3: 实现 tags.ts**

`src/tags.ts`:
```ts
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";

const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"]);

export interface TagInfo {
  tag: string;
  count: number;
  pages: string[];
}

export async function collectTags(root: string): Promise<TagInfo[]> {
  const files = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const tagMap = new Map<string, string[]>();
  for (const wikiPath of files) {
    if (managementPages.has(wikiPath)) continue;
    try {
      const parsed = matter(await readFile(join(root, wikiPath), "utf8"));
      if (Array.isArray(parsed.data.tags)) {
        for (const t of parsed.data.tags) {
          if (typeof t !== "string") continue;
          if (!tagMap.has(t)) tagMap.set(t, []);
          tagMap.get(t)!.push(wikiPath);
        }
      }
    } catch { /* skip */ }
  }
  return [...tagMap.entries()]
    .map(([tag, pages]) => ({ tag, count: pages.length, pages: pages.sort() }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/tags.test.ts`
Expected: PASS

- [ ] **Step 5: 在 cli.ts 加 tags 分支**

在 `diff` 分支后插入：
```ts
  if (command === "tags") {
    const positional = rest.filter((arg) => !arg.startsWith("--"));
    const asJson = rest.includes("--json");
    const { collectTags } = await import("./tags.js");
    const tags = await collectTags(root);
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
```

- [ ] **Step 6: 运行测试 + typecheck + 提交**

Run: `npx vitest run tests/tags.test.ts`（PASS）
```bash
npm run typecheck
git add src/tags.ts tests/tags.test.ts src/cli.ts
git -c commit.gpgsign=false commit -m "feat: add cask tags command"
```

---

## Task 4.3: `cask sync` 命令

**Files:**
- Modify: `src/git.ts`（新增 `syncVault`）
- Create: `tests/sync.test.ts`
- Modify: `src/cli.ts`（新增 `sync` 分支）

**Interfaces:**
- Produces (git.ts): `syncVault(root, direction: "both" | "pull" | "push"): Promise<{ ok: boolean; stdout: string; stderr: string }>`
- CLI: `cask sync [--pull | --push]`。默认 `pull --rebase && push`。

- [ ] **Step 1: 写失败测试**

`tests/sync.test.ts`:
```ts
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

describe("cask sync", () => {
  it("exits 1 when not a git repository", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-sync-nogit-"));
    const result = await runCli(["sync"], { cwd: root });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("git");
  });

  it("accepts --pull and --push flags (parses without unknown command)", async () => {
    // 仅验证参数解析路径，真实 push/pull 需远程，这里测非 git 报错路径一致即可
    const root = await mkdtemp(join(tmpdir(), "cask-sync-flags-"));
    const resultPull = await runCli(["sync", "--pull"], { cwd: root });
    expect(resultPull.exitCode).toBe(1);
    const resultPush = await runCli(["sync", "--push"], { cwd: root });
    expect(resultPush.exitCode).toBe(1);
  });
});
```

注：sync 的真实网络行为不在单测覆盖（需远程）。测试聚焦参数解析与非 git 报错。

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/sync.test.ts`
Expected: FAIL — unknown command

- [ ] **Step 3: 在 git.ts 加 syncVault**

在 `src/git.ts` 末尾追加：
```ts
export interface SyncResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export async function syncVault(root: string, direction: "both" | "pull" | "push"): Promise<SyncResult> {
  if (!(await isGitRepository(root))) {
    return { ok: false, stdout: "", stderr: "Not a git repository. Run 'cask init' first." };
  }
  let stdout = "";
  let stderr = "";
  try {
    if (direction === "both" || direction === "pull") {
      try {
        const r = await execFileAsync("git", ["pull", "--rebase"], { cwd: root, encoding: "utf8" });
        stdout += r.stdout;
        stderr += r.stderr;
      } catch (e) {
        return { ok: false, stdout, stderr: `git pull --rebase failed: ${(e as Error).message}\nResolve conflicts manually.` };
      }
    }
    if (direction === "both" || direction === "push") {
      try {
        const r = await execFileAsync("git", ["push"], { cwd: root, encoding: "utf8" });
        stdout += r.stdout;
        stderr += r.stderr;
      } catch (e) {
        return { ok: false, stdout, stderr: `git push failed: ${(e as Error).message}` };
      }
    }
    return { ok: true, stdout, stderr };
  } catch (e) {
    return { ok: false, stdout, stderr: (e as Error).message };
  }
}
```

- [ ] **Step 4: 在 cli.ts 加 sync 分支**

在 `tags` 分支后插入：
```ts
  if (command === "sync") {
    const pull = rest.includes("--pull");
    const push = rest.includes("--push");
    const direction = pull ? "pull" : push ? "push" : "both";
    const { syncVault } = await import("./git.js");
    const result = await syncVault(root, direction);
    return {
      exitCode: result.ok ? 0 : 1,
      stdout: result.stdout,
      stderr: result.stderr
    };
  }
```

- [ ] **Step 5: 运行测试验证通过**

Run: `npx vitest run tests/sync.test.ts`
Expected: PASS（2 tests）

- [ ] **Step 6: typecheck + 提交**

```bash
npm run typecheck
git add src/git.ts src/cli.ts tests/sync.test.ts
git -c commit.gpgsign=false commit -m "feat: add cask sync command (pull --rebase && push)"
```

---

## Task 4.4: 创建 `src/feed.ts`（RSS + sitemap + 精简索引）

**Files:**
- Create: `src/feed.ts`
- Test: `tests/feed.test.ts`

**Interfaces:**
- Produces:
  - `generateRssFeed(pages: FeedPage[]): string`（RSS 2.0 XML，前 20，按 updated 降序）
  - `generateSitemap(pages: FeedPage[], baseUrl: string): string`（sitemap XML，仅 public）
  - `generateSiteSearchIndex(index: SearchIndex): { terms: Record<string, string[]>; docs: Record<string, { title: string; slug: string }> }`（精简版）
  - `FeedPage = { slug: string; title: string; updated: string; visibility: "public" | "private"; published: boolean; body: string }`
- Consumes: `SearchIndex` type from `src/search.ts`。

- [ ] **Step 1: 写失败测试**

`tests/feed.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { generateRssFeed, generateSitemap, generateSiteSearchIndex, type FeedPage } from "../src/feed.js";

const pages: FeedPage[] = [
  { slug: "tmux", title: "tmux", updated: "2026-06-22T10:00:00Z", visibility: "public", published: true, body: "body" },
  { slug: "private-page", title: "Private", updated: "2026-06-22T11:00:00Z", visibility: "private", published: true, body: "body" },
  { slug: "old", title: "Old", updated: "2026-06-01T00:00:00Z", visibility: "public", published: true, body: "body" },
];

describe("generateRssFeed", () => {
  it("produces valid RSS 2.0 XML with public pages sorted by updated desc, max 20", () => {
    const xml = generateRssFeed(pages);
    expect(xml).toContain("<rss");
    expect(xml).toContain("version=\"2.0\"");
    expect(xml).toContain("<title>tmux</title>");
    expect(xml).toContain("<title>Old</title>");
    expect(xml).not.toContain("<title>Private</title>"); // private excluded
    // tmux (06-22 10:00) before old (06-01)
    expect(xml.indexOf("tmux")).toBeLessThan(xml.indexOf("Old"));
  });

  it("escapes XML special chars in title", () => {
    const xml = generateRssFeed([{ slug: "x", title: "A & B <C>", updated: "2026-06-22T00:00:00Z", visibility: "public", published: true, body: "" }]);
    expect(xml).toContain("A &amp; B &lt;C&gt;");
  });
});

describe("generateSitemap", () => {
  it("produces sitemap XML with public page URLs", () => {
    const xml = generateSitemap(pages, "https://example.com");
    expect(xml).toContain("<urlset");
    expect(xml).toContain("https://example.com/wiki/tmux/");
    expect(xml).toContain("https://example.com/wiki/old/");
    expect(xml).not.toContain("private-page");
  });
});

describe("generateSiteSearchIndex", () => {
  it("produces slim index with terms and doc titles/slugs", () => {
    const index = {
      version: 1, totalDocs: 1, builtAt: 1,
      postings: { "tmux": { "doc:wiki/general/concepts/tmux.md": { tf: 1 } } },
      docStore: { "doc:wiki/general/concepts/tmux.md": { path: "wiki/general/concepts/tmux.md", title: "tmux", length: 5 } },
      fileStats: {},
    };
    const slim = generateSiteSearchIndex(index as any);
    expect(slim.terms["tmux"]).toContain("wiki/general/concepts/tmux.md");
    expect(slim.docs["wiki/general/concepts/tmux.md"].title).toBe("tmux");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/feed.test.ts`
Expected: FAIL — cannot find module

- [ ] **Step 3: 实现 feed.ts**

`src/feed.ts`:
```ts
import type { SearchIndex } from "./search.js";

export interface FeedPage {
  slug: string;
  title: string;
  updated: string;
  visibility: "public" | "private";
  published: boolean;
  body: string;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function generateRssFeed(pages: FeedPage[]): string {
  const publicPages = pages
    .filter((p) => p.published && p.visibility === "public")
    .sort((a, b) => b.updated.localeCompare(a.updated))
    .slice(0, 20);
  const items = publicPages.map((p) => `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>/wiki/${escapeXml(p.slug)}/</link>
      <guid>/wiki/${escapeXml(p.slug)}/</guid>
      <pubDate>${new Date(p.updated).toUTCString()}</pubDate>
    </item>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Wiki</title>
    <description>Published wiki pages</description>
${items}
  </channel>
</rss>
`;
}

export function generateSitemap(pages: FeedPage[], baseUrl: string): string {
  const urls = pages
    .filter((p) => p.published && p.visibility === "public")
    .map((p) => `  <url>
    <loc>${escapeXml(baseUrl.replace(/\/$/, ""))}/wiki/${escapeXml(p.slug)}/</loc>
    <lastmod>${p.updated.slice(0, 10)}</lastmod>
  </url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export function generateSiteSearchIndex(index: SearchIndex): {
  terms: Record<string, string[]>;
  docs: Record<string, { title: string; slug: string }>;
} {
  const terms: Record<string, string[]> = {};
  for (const [term, postings] of Object.entries(index.postings)) {
    terms[term] = Object.keys(postings).map((id) => index.docStore[id]?.path).filter((p): p is string => Boolean(p));
  }
  const docs: Record<string, { title: string; slug: string }> = {};
  for (const info of Object.values(index.docStore)) {
    docs[info.path] = { title: info.title, slug: info.path.split("/").pop()!.replace(/\.md$/, "") };
  }
  return { terms, docs };
}
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/feed.test.ts`
Expected: PASS（4 tests）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/feed.ts tests/feed.test.ts
git -c commit.gpgsign=false commit -m "feat: add feed.ts for RSS/sitemap/site-search-index"
```

---

## Task 4.5: publish 集成 RSS/sitemap/精简索引

**Files:**
- Modify: `src/publish.ts`（调用 feed.ts 生成三个文件到 out）
- Modify: `tests/publish.test.ts`（补断言）

**Interfaces:**
- Consumes: `generateRssFeed` / `generateSitemap` / `generateSiteSearchIndex` from Task 4.4；`loadIndex` from search.ts。

- [ ] **Step 1: 在 publish.test.ts 补失败测试**

在 `tests/publish.test.ts` 末尾补：
```ts
  it("generates RSS, sitemap, and site search index", async () => {
    const root = await makeVault();
    const out = await mkdtemp(join(tmpdir(), "cask-astro-feed-"));
    await writeFile(join(root, "wiki/general/concepts/rag.md"), page("RAG", {
      published: true, visibility: "public"
    }), "utf8");
    await publishVault(root, out);
    expect(await exists(join(out, "feed.xml"))).toBe(true);
    expect(await exists(join(out, "sitemap.xml"))).toBe(true);
    expect(await exists(join(out, "search-index.json"))).toBe(true);
    const rss = await readFile(join(out, "feed.xml"), "utf8");
    expect(rss).toContain("<rss");
    expect(rss).toContain("RAG");
    const sitemap = await readFile(join(out, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("<urlset");
    const search = JSON.parse(await readFile(join(out, "search-index.json"), "utf8"));
    expect(search.docs).toBeDefined();
  });
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run tests/publish.test.ts -t "RSS"`
Expected: FAIL — feed.xml 不存在

- [ ] **Step 3: 修改 publish.ts 生成三个文件**

在 `src/publish.ts` 顶部 import 补：
```ts
import { generateRssFeed, generateSitemap, generateSiteSearchIndex, type FeedPage } from "./feed.js";
import { loadIndex } from "./search.js";
```

在 `publishVault` 的 `relations.json` 写入之后、`clean` 处理之前，插入：
```ts
  // RSS feed
  const feedPages: FeedPage[] = publishable.map((p) => {
    const validation = validateWikiPage(p.markdown, p.wikiPath);
    return {
      slug: p.slug,
      title: validation.page?.title ?? p.slug,
      updated: typeof validation.page?.updated === "string" ? validation.page.updated : new Date().toISOString(),
      visibility: validation.page?.visibility ?? "private",
      published: validation.page?.published ?? false,
      body: p.markdown,
    };
  });
  written.push("feed.xml");
  if (!options.dryRun) {
    await writeText(join(out, "feed.xml"), generateRssFeed(feedPages));
  }

  // Sitemap
  written.push("sitemap.xml");
  if (!options.dryRun) {
    await writeText(join(out, "sitemap.xml"), generateSitemap(feedPages, "https://example.com"));
  }

  // Site search index (slim)
  written.push("search-index.json");
  if (!options.dryRun) {
    const index = await loadIndex(root);
    const slim = index ? generateSiteSearchIndex(index) : { terms: {}, docs: {} };
    await writeText(join(out, "search-index.json"), `${JSON.stringify(slim, null, 2)}\n`);
  }
```

- [ ] **Step 4: 运行测试验证通过**

Run: `npx vitest run tests/publish.test.ts`
Expected: PASS（含新用例 + 现有用例全绿）

- [ ] **Step 5: typecheck + 提交**

```bash
npm run typecheck
git add src/publish.ts tests/publish.test.ts
git -c commit.gpgsign=false commit -m "feat: publish generates RSS, sitemap, and site search index"
```

---

## Task 4.6: 更新 `--help`、README、命令参考文档

**Files:**
- Modify: `src/cli.ts`（help 文本补 diff/tags/sync/ask）
- Modify: `README.md`
- Modify: `scaffold.ts`（若生成命令参考页则更新）

- [ ] **Step 1: 补 help 文本**

在 help 文本的 Commands 段，按字母序补齐所有新命令：
```
  ask [path] <text> [--save]       Ask a question with RAG over the wiki
                                        Calls the configured agent with top-k context.
    --save                          Save the answer as a comparison page and commit
  diff <page> [--full] [--json]    Show git history of a wiki page
  links <page> [--json]            Show related/backlinks/sources of a page
  graph [--json] [--domain <id>]   Output wiki graph (mermaid or JSON)
  orphans [--json]                 List wiki pages with no backlinks
  query [path] <text>              Search wiki pages by text (TF-IDF)
                                        Returns JSON with path, title, snippet, score.
  reindex [path]                   Rebuild the search index (TF-IDF)
  stats [path] [--json]            Show vault size, distribution, and health
  status [path] [--json]           Show ingest queue and uningested raw files
  sync [--pull | --push]           Sync vault with git remote (pull --rebase && push)
  tags [name] [--json]             List tags or pages with a tag
```

- [ ] **Step 2: 更新 README 功能表**

在 `README.md` 的功能表格中补 ask/links/graph/orphans/stats/status/diff/tags/sync 行，并在命令参考表补对应用法。

- [ ] **Step 3: 验证 help + 全量测试**

```bash
npm run typecheck
npx tsx src/cli.ts --help
npm test
```
Expected: help 输出含所有新命令；全量测试 PASS。

- [ ] **Step 4: 提交**

```bash
git add src/cli.ts README.md
git -c commit.gpgsign=false commit -m "docs: document ask/links/graph/orphans/stats/status/diff/tags/sync commands"
```

---

## 完成验证（所有批次结束后）

- [ ] **全量测试通过**

Run: `npm test`
Expected: 全部 PASS，无 skipped/fail。

- [ ] **类型检查通过**

Run: `npm run typecheck`
Expected: 无错误。

- [ ] **手测冒烟**

在一个测试 vault 上依次跑：`cask links`、`cask graph`、`cask orphans`、`cask ask "..."`、`cask ask "..." --save`、`cask status`、`cask stats`、`cask ingest --retry`、`cask diff`、`cask tags`、`cask sync`、`cask publish`，确认每个命令可正常执行或给出合理报错。

- [ ] **提交计划本身（如未提交）**

```bash
git add docs/plans/2026-06-22-feature-completion.md docs/designs/2026-06-22-feature-completion-design.md
git -c commit.gpgsign=false commit -m "docs: feature completion plan and design" --allow-empty
```
