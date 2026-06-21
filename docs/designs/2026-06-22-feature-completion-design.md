# 功能完善设计：检索问答 / 图谱 / 度量 / 稳健性 / 发布增强

> 日期: 2026-06-22
> 状态: 已确认，待写实现计划

## 背景

`cask-wiki` 当前实现了 init / ingest / lint / query / reindex / publish / doctor 七个命令。基于对项目的审查，识别出若干功能缺口：`query --answer` 名不副实（仅抽取式拼接）、`comparisons`/`maps` 目录悬空（无查询反哺）、backlinks 仅在 publish 内部生成（本地无图谱命令）、缺度量与健康度视图、ingest 失败无 resume 能力、publish 无 RSS/sitemap/站点搜索数据。

本设计新增约 10 个命令与若干模块，分 4 个可独立测试的批次交付。**核心约束不变**：0 新依赖、TypeScript、本地优先、中文优先、CLI 非交互。

---

## 总体架构

### 新增命令全景

| 命令 | 层 | 说明 |
|------|-----|------|
| `ask` | 检索/问答 | RAG 问答；`--save` 反哺 comparisons 页 |
| `links` / `graph` / `orphans` | 图谱 | 共用 `relations.ts` |
| `stats` | 度量 | 规模/分布/stale |
| `status` | 度量 | 待 ingest 队列 + resume 待重试 |
| `ingest --retry` | 稳健性 | 只重跑 failed |
| `diff` / `tags` / `sync` | 杂项 | git 演变 / tag 聚合 / push-pull |
| publish 增强 | 发布 | RSS + sitemap + 精简搜索索引 |

### 新增/改动模块

```
新增:
  src/relations.ts    # buildRelations()，links/graph/orphans/publish 共用
  src/ask.ts          # RAG 问答 + --save 反哺
  src/stats.ts        # 规模/分布/健康度
  src/status.ts       # 待 ingest 队列 + retry 状态
  src/ingest-state.ts # .cask/ingest-state.json 读写
  src/diff.ts         # git log 封装（单页演变）
  src/tags.ts         # tag 聚合
  src/sync.ts         # git push/pull 薄封装
  src/feed.ts         # RSS + sitemap + 精简索引导出（publish 增强）

改动:
  src/cli.ts          # 接入新命令、移除 query --answer
  src/answer.ts       # 删除（功能并入 ask）
  src/query.ts        # 移除 --answer 分支
  src/publish.ts      # 改用 relations.ts，加 RSS/sitemap/精简索引导出
  src/agent.ts        # 复用 ShellAgentRunner（ask 复用）
  src/runs.ts         # ingest-state 联动（写 run 时更新状态）
  src/git.ts          # 新增 getPageHistory / syncVault
  src/scaffold.ts     # 更新帮助页/命令参考文档
  src/paths.ts        # 可能新增 wiki 路径解析辅助
```

### 关键决策

- **0 新依赖铁律不变**：RSS/sitemap 全手写文本格式，站点搜索复用裁剪版 `search-index.json`。
- **ask 复用现有 agent runner**：`ShellAgentRunner` + `resolveAgentInvocation` 已就绪，ask 只做"检索→拼 context→调一次 agent"。
- **relations.ts 是图谱层单一数据源**：backlinks 只算一次，publish 顺带瘦身（行为零变化）。
- **状态与审计分离**：`ingest-state.json` 是当前快照，`runs/` 仍是完整历史。

### 分阶段交付

4 个批次，每批结束都是可用软件。推荐顺序 1→2→3→4：

- **批次 1 — 图谱层**：`relations.ts` + `links`/`graph`/`orphans` + `publish` 改造。
- **批次 2 — 检索/问答层**：`ask`（含 `--save` 反哺）+ 移除 `query --answer`。
- **批次 3 — 度量与稳健性**：`ingest-state` + `ingest --retry` + `status` + `stats`。
- **批次 4 — 杂项与发布**：`diff`/`tags`/`sync` + publish 增强。

---

## 批次 1：图谱层

### `src/relations.ts`

```ts
interface RelationEntry {
  related: string[];   // 该页 frontmatter related 指向的 wiki 路径
  backlinks: string[]; // 谁的 related 指向该页
  sources: string[];   // frontmatter sources
}
interface Relations {
  version: number;
  builtAt: number;
  pages: Record<string, RelationEntry>;  // key = wiki 相对路径
}
export async function buildRelations(root: string): Promise<Relations>
```

实现：扫 `wiki/**/*.md`（排除管理页 index/log/hot/dashboard，沿用 `search.ts` 的 `MANAGEMENT_PAGES`），解析 frontmatter 的 `related`/`sources`，反推 backlinks。与 `publish.ts` 现有 backlinks 逻辑完全等价，仅抽出来复用。

### `cask links <page>`

打印某页的关系：

```
Links: wiki/tech/concepts/tmux.md
  → related (3): wiki/tech/entities/terminal.md, ...
  ← backlinks (2): wiki/tech/maps/shell-tools.md, ...
  ⛯ sources (1): raw/tech/articles/shell.md
```

- `<page>` 接受 wiki 路径或 `[[wikilink]]` 形式；找不到 → exit 1 + 提示。
- `--json` 输出 RelationEntry。

### `cask graph`

- 默认 mermaid（`graph LR`，节点用 slug/标题，边 = related，管理页不出现）。
- `--json`：`{ nodes: [{path,title,domain,type}], edges: [{from,to}], builtAt }`。
- `--domain <id>` 过滤。
- 节点过多（>200）截断并提示用 `--domain`。

### `cask orphans`

- 判定标准：**无 backlinks 且非管理页**的 wiki 页（"图谱里的孤岛"语义，与 lint 的 `related.missing` 互补不重叠）。
- `--json` 出数组。
- 空 → exit 0 + "No orphan pages."

### `publish.ts` 改造

`publishVault` 内部 backlinks 构建改为 `await buildRelations(root)`，`relations.json` 直接落盘 `Relations` 结构。零行为变化，消除重复。

### 测试

- `relations.test.ts`：构造含 related/sources 的多页 vault，断言 backlinks 反推正确、管理页排除、循环引用正确。
- `links.test.ts` / `graph.test.ts` / `orphans.test.ts`：各自通过 `runCli` 端到端测，含 `--json` 与错误路径。
- `publish.test.ts`：现有测试全绿（回归保护）。

---

## 批次 2：检索/问答层

### `cask ask <问题>` 流程

```
1. 检索: 复用 search.ts → top-k（默认 5）
2. 拼 context: 读 top-k 页正文 → 去掉 frontmatter → 拼成 context 块（带 [path] 标记）
3. 拼 prompt: 系统指令 + context + 用户问题 + 引用要求
4. 调 agent: 复用 ShellAgentRunner (resolveAgentInvocation)
   - 无 agent 配置 → 打印 prompt 供手动复制（与 ingest dry-run 一致）
5. 输出: agent stdout（答案）+ 引用清单（命中的 wiki 路径 + sources）
6. --save: 把答案落成 comparisons 页 → lint → 重建索引 → commit
```

### `--save` 反哺的 comparisons 页

落到 `wiki/<domain>/comparisons/<slug>.md`。domain 取 top-k 命中页中出现最多的 domain（多数表决），平局取第一个命中页的 domain。frontmatter 按 `schema.ts` 的 `wikiPageSchema`：

```yaml
---
type: comparison
domain: [tech]
title: "tmux vs nohup"
aliases: []
created: <now>
updated: <now>
sources: [<命中的 raw 路径去重>]
source_count: N
related: [<命中的 wiki 页去重>]
tags: [ask-generated]
status: active
confidence: medium
published: false
visibility: private
slug: tmux-vs-nohup
human_edited: false
---
<body = agent 生成的答案，含引用>
```

slug 用现有 `slug.ts`，文件名冲突时追加 `-2`。走和 ingest 一样的 lint→reindex→commit（复用 `lintVault` + `buildIndex`/`saveIndex` + `commitVaultManagedChanges`）。

### prompt 设计

复用 `agent.ts` 风格（要求 agent 先读 vault 规则），但 ask 的 prompt 更短，重点：
- 给定 context（top-k 页摘要）
- 回答用户问题
- 必须引用 `[wiki/path]`
- 若 context 不足，明确说"本地 wiki 无足够信息"

### 移除 `query --answer`

- 删 `src/answer.ts`。
- `cli.ts` 移除 `query` 的 `--answer` 分支与 `answerWiki` 调用。
- 更新 `--help` 文本与 `docs/reference/commands.md`。
- `tests/answer.test.ts` 删除。

### 测试

- `ask.test.ts`：dry-run（无 agent 配置）→ 打印 prompt；有 agent（mock runner）→ 返回答案 + 引用；`--save` → comparisons 页生成、frontmatter 符合 schema、lint 通过、被 commit。
- `query.test.ts`：更新（移除 `--answer` 断言）。

---

## 批次 3：度量与稳健性

### `src/ingest-state.ts` 与 `.cask/ingest-state.json`

```ts
type IngestStatus = "pending" | "done" | "failed";
interface IngestStateItem {
  status: IngestStatus;
  updatedAt: number;   // epoch ms
  runId?: string;      // 关联 runs/ 审计日志
  error?: string;      // failed 时的错误摘要
}
interface IngestState {
  version: number;
  items: Record<string, IngestStateItem>;  // key = raw 相对路径
}
export async function readIngestState(root): Promise<IngestState>
export async function writeIngestState(root, state): Promise<void>
export async function setIngestStatus(root, rawPath, status, opts?): Promise<void>
export async function getFailedTargets(root): Promise<string[]>   // status != done
```

### `ingest` 流程改造（联动状态）

在现有串行循环里，每个 raw 前后加状态更新：

```
for rawPath in targets:
  setIngestStatus(rawPath, "pending")
  try:
    result = runIngestTask(...)
    if agent 失败 (exitCode != 0): setIngestStatus(rawPath, "failed", {error})
    else: setIngestStatus(rawPath, "done", {runId})
  catch: setIngestStatus(rawPath, "failed", {error})
```

删除场景（`prepareRemoveTask`）同样更新状态。审计日志 `runs.ts` 不变（仍是完整历史），状态文件是独立的当前快照。

### `cask ingest --retry`

- 只挑 `getFailedTargets()`（status 为 failed 或 pending）的 raw 重跑。
- 与正常 `ingest` 互斥：给了 `--retry` 就不扫 git 变更、不读显式路径。
- 重跑流程完全复用现有 ingest 循环（含 lint/reindex/commit）。
- 成功后状态转 done。

### `cask status`

输出（人读，`--json` 出结构化）：

```
Ingest queue (2):
  - raw/tech/articles/foo.md   [failed] last attempt 2h ago: agent exit 1
  - raw/work/notes/bar.md      [pending] (interrupted)

No changed raw files awaiting ingest.
```

数据源：`ingest-state.json`（failed/pending 项）+ `git status` 变更但未 ingest 的 raw（复用 lint 的 `raw.uningested` 检测逻辑）。failed 是欠重试，未 ingest 是欠首次处理，两者共同构成"我欠什么"。空队列 → exit 0 + "All caught up."

### `cask stats`

纯遍历 wiki/ + .cask/runs/ + ingest-state，零依赖产出：

```
Pages: 42 (entities 18, concepts 12, sources 8, comparisons 2, maps 2)
Domains: tech (28), work (14)
Status: active 35 | stub 4 | needs-update 2 | deprecated 1
Tags top: shell(8), python(5), llm(4)
Stale (not updated in 30d): 6 pages
Ingest activity (last 7d): 3 runs, 5 files ingested, 1 failed
Index: 42 docs, built 2026-06-22 03:48
```

- `--json` 出结构化。
- stale 天数阈值 30 硬编码，YAGNI 不做配置。

### 测试

- `ingest-state.test.ts`：读写、状态流转、顺序写。
- `status.test.ts` / `stats.test.ts`：构造 vault 断言输出。
- `cli.test.ts` 的 ingest 部分：补 `--retry` 用例（failed 项被重跑、done 项被跳过）。
- 回归：现有 ingest 测试补"状态被正确更新"的断言。

---

## 批次 4：杂项与发布增强

### `cask diff <page>`

- 封装 `git log` 看单个 wiki 页的演变历史。
- 默认输出最近 5 次提交摘要（date / hash / subject）。
- `--full` 显示完整 patch（`git log -p`）。
- `<page>` 接受 wiki 路径或 `[[wikilink]]`；找不到 → exit 1。
- `--json`：`{ path, commits: [{hash,date,subject}] }`。
- 依赖 `git.ts` 新增 `getPageHistory(root, path)`。

### `cask tags` / `cask tags <name>`

- `cask tags`：聚合所有 wiki 页 frontmatter 的 `tags`，按频次降序输出。
- `cask tags <name>`：列出带该 tag 的页面路径。
- `--json`：`{ tag: count }` 或 `{ tag, pages: [...] }`。
- 独立轻量遍历（tags 与关系正交，不强耦合 relations.ts）。

### `cask sync`

- 默认：`git pull --rebase && git push`（rebase 保持线性历史，契合项目 commit 风格）。
- `--pull` / `--push`：单向。
- 冲突时 exit 1 + 提示手动解决（不自动 force）。
- 依赖 `git.ts` 新增 `syncVault`。
- 非 git vault → exit 1 + 提示先 `cask init`。

### publish 增强（`src/feed.ts` + `publish.ts`）

publish 在现有 Astro 导出基础上，额外生成：

1. **RSS feed** (`feed.xml`)：手写 RSS 2.0 文本。条目 = 已发布的 public source/comparison 页，按 `updated` 降序，取前 20。
2. **sitemap** (`sitemap.xml`)：手写 sitemap XML。URL = Astro 路由（`/wiki/<slug>/`），仅 public 页。
3. **站点搜索数据** (`search-index.json`)：精简版索引（terms + docStore title/slug，不含完整 postings 内部结构），供 Astro 前端做站内全文搜索。复用 `search.ts` 索引，裁剪后落盘到输出目录。

三个文件写到 `publish.out`。`--dry-run` 时在预览里列出。新增 `src/feed.ts` 封装 RSS/sitemap/精简索引生成，publish 调用它。

### `--help` 与文档

- `cli.ts` 的 `--help` 文本补充所有新命令。
- `scaffold.ts` 更新生成的命令参考文档。
- `README.md` 功能表更新。

### 测试

- `diff.test.ts` / `tags.test.ts` / `sync.test.ts`：各自通过 `runCli` 测，含错误路径与 `--json`。
- `feed.test.ts`：构造 public vault，断言 RSS/sitemap/精简索引 XML 结构正确（字段、转义、截断）。
- `publish.test.ts`：补 RSS/sitemap/索引导出的回归断言。

---

## 全局约束（对每个任务隐式生效）

- 0 新依赖（保持 fast-glob / gray-matter / zod）。
- TypeScript（ES2022），`npm run typecheck` 必须通过。
- 每个新模块需有 vitest 测试文件。
- ingest 永远串行（含 `--retry`）。
- scaffold 用 `flag:"wx"` 不破坏人工编辑。
- 中文优先，CLI 非交互不弹确认。
- 复用现有模式：`runCli` 命令分发、`ProgressReporter`、`--json` 约定、`readConfig`、`getChangedFiles`。
