# 命令参考

## 概览

`cask` 提供以下命令：

| 命令 | 功能 |
|------|------|
| `init` | 创建 vault |
| `ingest` | 摄入 raw 文件，自动更新 wiki 页面 |
| `lint` | 检查 vault 完整性 |
| `query` | 搜索 wiki 页面 |
| `ask` | RAG 问答 |
| `links` | 显示页面关联关系 |
| `graph` | 输出知识图谱 |
| `orphans` | 列出无反向链接的页面 |
| `status` | 显示摄入队列状态 |
| `stats` | 显示 vault 统计 |
| `diff` | 显示页面 git 提交历史 |
| `tags` | 列出标签或标签下的页面 |
| `sync` | 同步 vault 到 git 远端 |
| `publish` | 导出 wiki 页面到 Astro |
| `doctor` | 诊断 vault 环境 |
| `--help` / `-h` | 显示帮助 |

全局选项：

- `--quiet` — 抑制进度输出（stderr），仅输出结果到 stdout
- `--verbose` — 显示额外进度细节（当支持时）

---

## init

创建 vault（知识库目录），包括目录结构、AGENT 规则文件、wiki 管理页面、模板和配置文件。

```bash
cask init [path] [--domains <list>]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录。如果未指定路径且当前目录是已有代码项目（检测到 package.json / Cargo.toml / pyproject.toml / go.mod / src / tests 中 ≥2 个特征），会显示明确拒绝信息。 |
| `--domains <list>` | 逗号分隔的域列表，格式为 `"id:名称,id:名称"`，如 `"tech:技术,work:工作"`。域 ID 用于目录命名（如 `raw/tech/`），域名称用于显示和文档。 |

### 交互式输入域

如果**未指定 `path`**、**未指定 `--domains`**、且**在 TTY 终端中运行**，`init` 会进入交互式模式：

```
输入域（每行一个，格式: id: 名称，描述），空行结束：
示例: tech: 技术学习，编程、架构、工具链
如果不分域，直接回车，我会创建默认 general 域。
> tech: 技术学习，编程、架构、工具链
> work: 工作记录，项目管理、团队协作
>
```

每行格式：`<id>: <名称>，<描述>`（名称和描述用中文或英文逗号分隔）。直接回车（无输入）创建默认单域 `general`。

### 行为

- 默认创建单域 `general`（通用知识库）
- 创建完整的 vault 目录结构（`raw/`、`wiki/`、`.cask/`、`templates/`）
- 生成 4 个 AGENT 规则文件（`AGENT.md`、`AGENT-schema.md`、`AGENT-workflows.md`、`AGENT-writing.md`）
- 初始化 git 仓库（如果目录还不是 git 仓库）
- 针对每个域创建 `raw/<id>/` 下的 5 个子目录和 `wiki/<id>/` 下的 5 个子目录

### 示例

```bash
# 当前目录创建单域 vault（TTY 下交互式输入域）
cask init

# 指定路径，单域
cask init ./my-wiki

# 多域
cask init ./my-wiki --domains "tech:技术学习,work:工作记录,ai:人工智能"

# 拒绝场景：在已有代码项目中未指定路径
# 输出: Refusing to initialize a vault in an existing project directory.
```

---

## ingest

检测 `raw/` 中新增、修改或删除的文件，生成结构化 prompt 交给 LLM Agent，由 Agent 创建或更新对应的 wiki 页面。Ingest 是核心流程。

```bash
cask ingest [path] [file]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录。当指定了 `file` 时，`path` 为第一个参数，`file` 为第二个参数。 |
| `file` | 指定单个 raw 文件路径。仅处理该文件。可简写为相对路径，如 `raw/general/articles/foo.md`。 |

### 无参数模式

不带任何参数运行时，自动通过 `git status --porcelain` 检测 `raw/*.md` 中新增或修改的文件，以及通过 `git diff --diff-filter=D` 检测已删除的 raw 文件。

### 已删除 raw 文件

检测到 raw 文件被删除时，生成清理 prompt，指导 Agent：

- 查找引用该 source 的所有 wiki 页面
- 从 `sources:` 列表中移除已删除的 source
- 更新 `source_count` 匹配新列表长度
- 如果无 source 保留，标记 `status: deprecated`
- 如果还有 source，添加批注 `> ⚠️ Source deleted: <path>`
- **永不删除 wiki 页面**

### Agent 配置与执行模式

| 条件 | 行为 |
|------|------|
| `agent.command` 未配置（或未设置） | **dry-run 模式**：打印完整 prompt 到终端，供手动复制给 LLM。审计日志写入 `.cask/runs/`，标记 mode 为 `dry-run`。 |
| `agent.command` 已配置 | **executed 模式**：自动将 prompt 通过 stdin 传给 Agent，等待执行结果。审计日志写入 `.cask/runs/`，标记 mode 为 `executed`。 |

支持自动化的 Agent runner：

| Agent | `agent.command` 配置值 |
|-------|----------------------|
| pi | `"pi -p"` 或 `"pi"` |
| Claude Code | `"claude"` |
| Codex | `"codex"` |
| 自定义 | 任意可通过 stdin 接收 prompt 的 CLI 命令 |

底层 runner 对已知 Agent 做特殊处理：`codex` → `codex --ask-for-approval never --sandbox workspace-write exec -`；`claude` → `claude --print`；其余走 shell 执行。

### 完整工作流

1. **检测变更** — 通过 git 发现 `raw/*.md` 中新增、修改、删除的文件
2. **串行处理每个文件/删除** — 为每篇变更文件生成结构化 prompt（含路径、域、完整 raw 内容、写作规范、工作流指令），逐个传给 Agent
3. **lint** — 对变更的文件运行 changed-scope 完整性检查
4. **重建搜索引擎索引** — lint 无错误时，自动重建倒排索引和 TF-IDF 数据，写入 `.cask/search-index.json`
5. **审计日志** — 每次运行记录到 `.cask/runs/<timestamp>/`：
   - `run.json` — 运行记录（目标文件、模式、lint 结果、是否提交）
   - `prompt.md` — 完整 prompt
   - `stdout.txt` — Agent 标准输出
   - `stderr.txt` — Agent 标准错误
6. **git commit** — lint 无错误时自动提交变更，commit message 格式如 `ingest: raw/tech/articles/foo.md; remove: raw/tech/articles/bar.md`

### 示例

```bash
# 自动检测并处理所有变更文件
cask ingest

# 指定单篇文件
cask ingest raw/tech/articles/tmux-notes.md

# 指定 vault 路径和单篇文件
cask ingest ./my-wiki raw/general/articles/foo.md

# 静默模式（不输出进度）
cask ingest --quiet
```

---

## lint

检查 vault 的完整性，分三级评估：P0 数据完整性、P1 知识图谱健康、P2 内容质量。

```bash
cask lint [path] [--full] [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录 |
| `--full` | 全量检查所有 wiki 文件。默认不传时仅检查 git 变更文件（changed-scope）。如果无变更文件，自动降级为全量检查。 |
| `--json` | JSON 格式输出（数组）。默认输出 Markdown 格式报告。 |

### 检查项目

#### P0 — 数据完整性

| 代码 | 检查项 | 严重度 |
|------|--------|--------|
| `schema.invalid` | Frontmatter schema 校验失败（必填字段缺失或格式错误） | error |
| `schema.source_count_mismatch` | `source_count` 声明值与 `sources` 列表实际长度不一致 | error |
| `source.missing` | `sources` 中引用的 raw 文件路径不存在 | error |
| `page.type_path_mismatch` | 页面 `type` 字段与存放路径不一致（如 `type: concept` 但文件在 `sources/` 下） | warning |
| `publish.visibility_mismatch` | `published: true` 但 `visibility` 不是 `public` | warning |
| `date.updated_before_created` | `updated` 日期早于 `created` 日期 | warning |
| `body.empty` | Wiki 页面 body 部分为空（去除标题后无内容） | warning |
| `source.domain_mismatch` | Source 路径的域不在页面 `domain` 列表中 | warning |

#### P1 — 知识图谱健康

| 代码 | 检查项 | 严重度 |
|------|--------|--------|
| `related.missing` | `related` 中引用的 wiki 页面路径不存在 | warning |
| `wikilink.missing` | `[[wikilink]]` 目标路径不存在 | warning |
| `domain.wiki_missing` | Raw 域没有对应的 wiki 域目录（如 `raw/tech/` 存在但 `wiki/tech/` 不存在） | warning |

#### P2 — 内容质量

| 代码 | 检查项 | 严重度 |
|------|--------|--------|
| `raw.uningested` | Raw 文件未被任何 wiki 页面的 `sources` 引用（可能在 raw/ 中有但未摄入） | warning |

### 输出格式

#### Markdown 默认格式

```markdown
# Wiki Lint Report — YYYY-MM-DD

## 域统计
| 域 | 页面数 | 来源数 | Errors | Warnings |
|---|---|---|---|---|
| general | 5 | 3 | 0 | 1 |
| tech | 3 | 2 | 1 | 0 |

## P0 — 数据完整性 (N issues)
- ❌ `source.missing`: source path does not exist: raw/tech/articles/gone.md (wiki/tech/concepts/foo.md)
- ⚠️ `date.updated_before_created`: updated must not be earlier than created (wiki/general/entities/bar.md)

## P1 — 知识图谱健康 (N issues)
_无问题_

## P2 — 内容质量 (N issues)
- ⚠️ `raw.uningested`: raw file is not referenced by any wiki page: raw/general/articles/old-note.md

## Summary
- Errors: 1
- Warnings: 2
```

#### JSON 格式

```json
[
  {
    "severity": "error",
    "code": "source.missing",
    "message": "source path does not exist: raw/tech/articles/gone.md",
    "path": "wiki/tech/concepts/foo.md"
  }
]
```

### 示例

```bash
# changed-scope（默认，仅检查 git 变更文件）
cask lint

# 全量检查
cask lint --full

# JSON 输出
cask lint --json

# 指定 vault 路径
cask lint ./my-wiki --full
```

---

## query

通过搜索引擎搜索 wiki 页面。支持中英文混合搜索，基于倒排索引和 TF-IDF 打分。

```bash
cask query [path] <text>
```

### 参数

| 参数 | 说明 |
|------|------|
| `text` | 搜索关键词，支持中英文混合。必需。如果未指定 vault 路径，`text` 为第一个参数。 |
| `path` | vault 路径，默认当前目录。当指定了 `text` 时，`path` 为第一个参数（从文件名判断，如果第一个参数对应有效路径则作为 path，否则作为 text）。 |

### 搜索引擎特性

- **倒排索引**：词项 → 文档列表的映射，记录每个文档中的词频（TF）
- **TF-IDF 打分**：词频（TF）= 词项在文档中出现的次数 / 文档总长度；逆文档频率（IDF）= log((总文档数 + 1) / (包含词项的文档数 + 1)) + 1；总分 = 各词项 TF × IDF 之和
- **中文分词**：unigram（单字）+ bigram（两字组合）
- **英文分词**：word-level，按非字母数字字符分割，转小写
- **返回 top 20**：按相关度从高到低排序
- **搜索结果**包含：`path`（wiki 路径）、`title`（页面标题）、`snippet`（最相关行，前 200 字符）、`score`（TF-IDF 分值）
- **零外部依赖**：纯 TypeScript 实现
- **缓存**：索引缓存在 `.cask/search-index.json`，ingest 后自动重建。查询时自动检测索引是否过期（通过文件 mtime/size 比较），过期则自动重建。

### 示例

```bash
# 基础搜索（JSON 输出）
cask query "tmux"

# 中文搜索
cask query "RAG 是什么"

# 指定 vault 路径
cask query ./my-wiki "transformer"
```

---

## publish

将 wiki 页面导出为 Astro 内容文件，用于搭建公开知识库站点。只导出 `published: true` 且 `visibility: public` 的页面，自动重写 Obsidian wikilink 为 Astro 路由格式。

```bash
cask publish [path] [--out <dir>] [--dry-run] [--clean]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录 |
| `--out <dir>` | 输出目录，优先级高于 `.cask/config.json` 中的 `publish.out` 配置。如果两者均未配置，命令报错退出。 |
| `--dry-run` | 预览模式。只显示将写入的文件列表，不实际写入磁盘。 |
| `--clean` | 清理模式。删除 Astro 输出目录中已不存在的 wiki 页面对应的过期文件。 |

### 发布规则

- **只导出** `published: true` **且** `visibility: public` 的页面
- **排除**以下管理页面：`wiki/index.md`、`wiki/log.md`、`wiki/hot.md`（`wiki/maps/dashboard.md` 在管理页面集中但由 schema 校验间接控制）
- **Wikilink 重写**：`[[wiki/tech/concepts/nohup]]` → `[nohup](/wiki/nohup/)`；`[[wiki/tech/concepts/nohup|标题]]` → `[标题](/wiki/nohup/)`。链接目标路径通过 slug 转换
- **输出 `relations.json`**：包含所有发布页面的 `related`、`backlinks`、`sources` 关系数据

### 输出产物

```
<out-dir>/
├── wiki/
│   ├── slug-1.md          ← 页面内容（frontmatter + 重写后的 body）
│   ├── slug-2.md
│   └── ...
└── relations.json         ← 关系数据
```

### --clean 行为

`--clean` 会扫描 `<out-dir>/wiki/` 下所有 `.md` 文件，与当前 publish 的输出列表对比。不在输出列表中的文件视为过期，予以删除。dry-run 模式下仅列出待删除文件，不实际删除。

### 示例

```bash
# 实际发布（使用 config.json 中的 publish.out）
cask publish

# 指定输出目录
cask publish --out ../astro-site/src/content

# 预览
cask publish --dry-run

# 清理过期文件
cask publish --clean

# 预览 + 清理（列出将删除的文件）
cask publish --dry-run --clean

# 指定 vault 路径和输出目录
cask publish ./my-wiki --out ../site/src/content
```

---

## doctor

诊断 vault 环境，检查各项配置和依赖是否就绪。

```bash
cask doctor [path] [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录 |
| `--json` | JSON 格式输出（默认 Markdown 格式报告） |

### 检查项

| 检查 ID | 检查内容 | 正常 | 异常 |
|---------|---------|------|------|
| `git.repository` | Git 仓库是否存在 | `.git` 目录存在 | 缺少 `.git` 目录（error） |
| `config.valid` | `.cask/config.json` 是否有效 | JSON 解析成功（ok） | 文件不存在（warning）；解析失败（error） |
| `vault.structure` | 必要目录是否存在 | `raw/`、`wiki/`、`.cask/` 都存在 | 任一目录缺失（error） |
| `agent.command` | Agent 命令是否可用 | 命令在 PATH 上可执行（ok） | 未配置（warning）；配置了但找不到命令（warning） |
| `publish.out` | 发布输出目录是否可写 | 目录可写入（ok） | 未配置（warning）；不可写（error） |
| `search.index` | 搜索引擎索引是否最新 | 索引存在且未过期（ok） | 索引未构建（warning）；索引过期（warning） |

### 输出格式

#### Markdown 格式

```markdown
# Wiki Doctor Report

- OK `git.repository`: Git repository found
- OK `config.valid`: .cask/config.json is valid JSON
- OK `vault.structure`: Required vault directories exist
- WARNING `agent.command`: No agent command configured
- WARNING `publish.out`: No publish.out configured
- WARNING `search.index`: Search index has not been built

## Summary
- Errors: 0
- Warnings: 3
```

#### JSON 格式

```json
{
  "ok": true,
  "checks": [
    { "id": "git.repository", "status": "ok", "message": "Git repository found" },
    { "id": "config.valid", "status": "ok", "message": ".cask/config.json is valid JSON" },
    { "id": "vault.structure", "status": "ok", "message": "Required vault directories exist" },
    { "id": "agent.command", "status": "warning", "message": "No agent command configured" }
  ]
}
```

`report.ok` 在**所有 check 都不是 error** 时为 `true`，有 warning 仍算 ok。

### 示例

```bash
# Markdown 格式报告
cask doctor

# JSON 格式
cask doctor --json

# 指定 vault 路径
cask doctor ./my-wiki --json
```

---

## --help / -h

显示帮助信息，包含所有命令的用法和示例。

```bash
cask --help
cask -h
```

### 输出内容

帮助信息包含：

- 命令列表（init、ingest、lint、query、publish、doctor）
- 每个命令的简要用法说明
- 全局选项（`--quiet`、`--verbose`、`--help`）
- 常用示例

### 示例

```bash
cask --help
cask -h
```

---

## 默认工作流

推荐的标准操作流程：

```bash
# 1. 创建 vault
cask init ./my-wiki --domains "tech:技术学习,work:工作"

# 2. 摄入 raw 文件（自动检测变更）
cd ./my-wiki
cask ingest

# 3. 检查完整性
cask lint --full

# 4. 发布到 Astro
cask publish --out ../site/src/content
```

## 审计日志结构

`ingest` 每次运行都会记录审计日志到 `.cask/runs/`：

```
.cask/runs/
└── YYYY-MM-DDTHH-mm-ss-sssZ/
    ├── run.json          # JSON: kind, startedAt, rawTargets, mode, lint, committed
    ├── prompt.md         # 完整 prompt（所有文件拼接）
    ├── stdout.txt        # Agent 标准输出
    └── stderr.txt        # Agent 标准错误
```

`run.json` 示例：

```json
{
  "kind": "ingest",
  "startedAt": "2026-06-06T12:00:00.000Z",
  "rawTargets": ["raw/general/articles/tmux.md"],
  "deletedTargets": [],
  "mode": "executed",
  "lint": {
    "warnings": 0,
    "errors": 0
  },
  "committed": true
}
```

---

## ask

用 RAG（检索增强生成）对 wiki 提问。检索 top-k 相关页面，拼成上下文后调用已配置的 agent 生成答案。未配置 agent 时打印 prompt（dry-run 模式）。

```bash
cask ask [path] <text> [--save]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录 |
| `text` | 问题文本，必需 |
| `--save` | 将答案作为 comparisons 页面保存并提交 |

### 示例

```bash
cask ask "RAG tradeoffs"
cask ask "tmux vs nohup" --save
cask ask ./my-wiki "什么是 transformer"
```

---

## links

显示一个 wiki 页面的 related、backlinks 和 sources 关系。

```bash
cask links <page> [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `page` | wiki 页面路径或 `[[wikilink]]` 格式，必需 |
| `--json` | JSON 格式输出 |

### 示例

```bash
cask links wiki/general/concepts/tmux.md
cask links "[[tmux]]" --json
```

---

## graph

输出 wiki 知识图谱，默认为 mermaid 格式，支持按域过滤。

```bash
cask graph [--json] [--domain <id>]
```

### 参数

| 参数 | 说明 |
|------|------|
| `--json` | JSON 格式输出（节点 + 边列表） |
| `--domain <id>` | 只输出指定域的子图 |

### 示例

```bash
cask graph
cask graph --json
cask graph --domain tech
```

---

## orphans

列出没有任何反向链接（backlinks）的 wiki 页面，帮助发现孤立知识。

```bash
cask orphans [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `--json` | JSON 格式输出（路径数组） |

### 示例

```bash
cask orphans
cask orphans --json
```

---

## status

显示摄入队列状态：未摄入的 raw 文件以及失败/待重试的摄入记录。

```bash
cask status [path] [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录 |
| `--json` | JSON 格式输出 |

### 示例

```bash
cask status
cask status --json
cask status ./my-wiki
```

---

## stats

显示 vault 大小、页面类型分布和健康摘要。

```bash
cask stats [path] [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `path` | vault 路径，默认当前目录 |
| `--json` | JSON 格式输出 |

### 示例

```bash
cask stats
cask stats --json
cask stats ./my-wiki
```

---

## diff

显示一个 wiki 页面的 git 提交历史。`--full` 展示更多提交并附上 patch 内容。

```bash
cask diff <page> [--full] [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `page` | wiki 页面路径或 `[[wikilink]]` 格式，必需 |
| `--full` | 显示最多 50 条提交并附 patch diff |
| `--json` | JSON 格式输出（`{ path, commits: [{hash, date, subject}] }`） |

### 示例

```bash
cask diff wiki/general/concepts/tmux.md
cask diff wiki/general/concepts/tmux.md --full
cask diff wiki/general/concepts/tmux.md --json
```

---

## tags

列出 vault 中所有标签及其频次，或列出某个标签下的所有页面。

```bash
cask tags [name] [--json]
```

### 参数

| 参数 | 说明 |
|------|------|
| `name` | 标签名，可选。不传时列出全部标签（按频次降序）。 |
| `--json` | JSON 格式输出 |

### 示例

```bash
# 列出所有标签及频次
cask tags

# 列出含 shell 标签的所有页面
cask tags shell

# JSON 格式
cask tags --json
cask tags shell --json
```

---

## sync

同步 vault 到 git 远端。默认执行 `git pull --rebase && git push`。

```bash
cask sync [--pull | --push]
```

### 参数

| 参数 | 说明 |
|------|------|
| `--pull` | 仅执行 `git pull --rebase` |
| `--push` | 仅执行 `git push` |

默认（不带参数）先 pull --rebase 再 push。

### 示例

```bash
cask sync
cask sync --pull
cask sync --push
```

---

## 退出码

| 退出码 | 含义 |
|--------|------|
| 0 | 成功 |
| 1 | 失败（lint 错误、缺失配置、Agent 执行失败、未知命令等） |

- `lint` — 有 error 级别诊断时退出 1
- `doctor` — 有 error 级别检查时退出 1
- `ingest` — lint 阶段有 error 时退出 1（不会提交）
- `publish` — 输出目录未配置时退出 1
- `query` — 未提供搜索文本时退出 1
- `ask` — 未提供问题文本时退出 1
- `diff` — 未提供页面路径或无历史时退出 1
- `sync` — 非 git 仓库或 git 操作失败时退出 1
- `init` — 在代码项目中无参数运行时退出 1
- 未知命令 — 退出 1