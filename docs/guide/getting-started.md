# 快速入门

`llm-wiki` 是一个本地优先的 CLI 工具，基于 [Andrej Karpathy 的 LLM Wiki 范式](https://gist.github.com/karpathy/1dd0294ef9567971c1e4348a90d69285)，将原始资料「编译」成结构化的个人知识库。

核心模型非常简单：

```
raw/    原始资料 —— 你放进去，LLM 只读
wiki/   编译后的知识 —— LLM 维护，你阅读
git     状态机 —— 每次操作可追溯
```

日常流程：

```
收集 → 把文章放到 raw/ 下
摄入 → llm-wiki ingest → Agent 自动写 wiki 页面
阅读 → 在 vault 下直接问 LLM
搜索 → llm-wiki query <关键词>
体检 → llm-wiki doctor + llm-wiki lint
发布 → llm-wiki publish
```

---

## 前置要求

- **Node.js 18+**（推荐 20 LTS 或更高）
- **npm**（随 Node.js 附带）
- **Git**（`init` 和 `ingest` 依赖 git 追踪变更）
- **一个 LLM Agent**（可选，用于自动 ingest）—— 支持 pi、Claude Code、Codex 等任意通过 stdin 接收 prompt 的 Agent

---

## 安装

```bash
# 克隆仓库
git clone <repo-url>
cd karpathy-llm-wiki

# 安装依赖
npm install

# 编译 TypeScript
npm run build

# 注册全局命令
npm link
```

验证安装：

```bash
llm-wiki --help
```

看到命令列表和示例即表示安装成功。

---

## 创建知识库

使用 `init` 命令创建 vault（知识库目录）：

```bash
# 单域（默认域名为 general/通用）
llm-wiki init ./my-wiki
```

```bash
# 多域 —— 按主题隔离知识
llm-wiki init ./my-wiki --domains "tech:技术学习,work:工作记录"
```

```bash
# 交互式 —— TTY 下无参数运行，会提示输入
llm-wiki init
```

> `--domains` 参数格式：逗号分隔的 `"域ID:域名称"` 对。域 ID 用于目录命名（如 `raw/tech/`），域名称用于显示和文档。

### init 创建了什么？

执行 `init` 后，vault 目录下会生成：

#### 目录结构

```
my-wiki/
├── raw/                     ← 原始资料（你放，LLM 只读）
│   └── <domain>/
│       ├── articles/        ← 文章
│       ├── papers/          ← 论文
│       ├── transcripts/     ← 转录稿
│       ├── data/            ← 数据文件
│       └── assets/          ← 图片等素材
├── wiki/                    ← 知识页面（LLM 维护）
│   ├── <domain>/
│   │   ├── sources/         ← 来源摘要页
│   │   ├── concepts/        ← 概念定义页
│   │   ├── entities/        ← 实体/人物/工具页
│   │   ├── comparisons/     ← 对比分析页
│   │   └── maps/            ← 主题导航页
│   ├── index.md             ← 总索引
│   ├── log.md               ← 操作日志
│   ├── hot.md               ← 会话热缓存
│   └── maps/dashboard.md    ← Dataview 仪表盘
├── AGENT.md                 ← LLM 主规则（身份、架构、安全规则）
├── AGENT-schema.md          ← 页面格式规范（frontmatter + 页面类型模板）
├── AGENT-workflows.md       ← 工作流定义（ingest/query/lint）
├── AGENT-writing.md         ← 写作规范 + 标签体系
├── templates/
│   └── web-clipper.md       ← Obsidian Web Clipper 剪藏模板
├── .llm-wiki/
│   ├── config.json          ← CLI 配置
│   ├── search-index.json    ← 搜索引擎缓存
│   └── runs/                ← ingest 审计日志
├── README.md                ← 知识库说明
└── .gitignore
```

#### 4 个 AGENT 规则文件

| 文件 | 用途 |
|------|------|
| `AGENT.md` | 主文件：身份定义、多域架构、会话规则、核心安全规则（raw/ 不可变、永不删除 wiki 页面） |
| `AGENT-schema.md` | Frontmatter 规范 + 五种页面类型模板（entity/concept/source/comparison/map） |
| `AGENT-workflows.md` | Ingest/Query/Lint 三大工作流的具体步骤 |
| `AGENT-writing.md` | 写作规范（中英文混合、交叉引用、矛盾处理）+ 标签体系 |

LLM Agent（如 pi）在 vault 目录下启动时会**自动加载**这些规则文件，无需额外配置。

#### wiki 管理页面

| 页面 | 说明 |
|------|------|
| `wiki/index.md` | 总索引，按域列出所有知识页面 |
| `wiki/log.md` | 操作日志，记录每次 ingest 和重要变更 |
| `wiki/hot.md` | 会话热缓存，约 500 词，LLM 在会话结束时自动更新，下次会话开始时自动读取 |
| `wiki/maps/dashboard.md` | Dataview 仪表盘，在 Obsidian 中展示知识库状态 |

#### 模板

| 文件 | 说明 |
|------|------|
| `templates/web-clipper.md` | Obsidian Web Clipper 模板，含占位符 `{{title}}`、`{{url}}`、`{{content}}` 等 |

#### 配置

`.llm-wiki/config.json` 初始内容：

```json
{
  "vault": ".",
  "domain": "general",
  "domains": [
    { "id": "general", "name": "通用", "description": "通用知识库" }
  ],
  "agent": {},
  "publish": {}
}
```

---

## 添加原始资料

`raw/` 目录是知识的原材料仓库。将你收集到的文章、笔记、论文等放入对应域的目录下：

```bash
# 手动添加
mkdir -p my-wiki/raw/general/articles
cp ~/Downloads/rag-notes.md my-wiki/raw/general/articles/
```

或者使用 **Obsidian Web Clipper** 配合 `templates/web-clipper.md` 模板，一键剪藏网页到 `raw/<domain>/articles/` 下。

### 支持的目录

| 目录 | 用途 |
|------|------|
| `raw/<domain>/articles/` | 博客文章、教程、文档等 |
| `raw/<domain>/papers/` | 学术论文、技术报告 |
| `raw/<domain>/transcripts/` | 播客、演讲、视频的转录稿 |
| `raw/<domain>/data/` | CSV、JSON 等结构化数据 |
| `raw/<domain>/assets/` | 图片、PDF 等媒体文件 |

原始资料必须是 Markdown 格式（`.md` 后缀），以便 LLM 读取和处理。

---

## 摄入（ingest）

`ingest` 是核心流程：检测 `raw/` 中新增或修改的文件，生成 prompt 交给 LLM Agent，由 Agent 创建或更新对应的 wiki 页面。

```bash
# 进入 vault 目录
cd my-wiki

# 无 Agent 配置 → 打印 prompt，手动复制给 LLM
llm-wiki ingest
```

输出示例：

```
No agent command configured. Copy the prompt below into your agent...
```

此时工具会输出一段完整的 prompt，你可以复制到任意 LLM（ChatGPT、Claude 等）中执行。

### 配置 Agent 实现自动 ingest

编辑 `.llm-wiki/config.json`，添加 `agent.command` 字段：

```json
{
  "agent": {
    "command": "pi -p"
  }
}
```

支持的 Agent：

| Agent | 配置值 | 说明 |
|-------|--------|------|
| pi | `"pi -p"` | 本机，免配置 |
| Claude Code | `"claude"` | Anthropic 官方 CLI |
| Codex | `"codex"` | OpenAI Codex CLI |
| 自定义 | `"my-agent --flag"` | 任意可从 stdin 读取 prompt 的 Agent |

配置后再次运行：

```bash
llm-wiki ingest
```

工具会自动将 prompt 传给 Agent，Agent 返回的 wiki 内容会被写入对应的 `wiki/` 目录。

### ingest 的完整流程

1. **检测变更** —— 通过 `git diff` 发现 `raw/*.md` 中新增或修改的文件
2. **生成 prompt** —— 为每篇变更的原始资料生成结构化 prompt，包含文件路径、内容、写作规范
3. **执行** —— 传给 Agent（自动）或打印到终端（手动）
4. **写入** —— Agent 返回的 wiki 页面写入 `wiki/<domain>/` 下
5. **检测删除** —— 如果 `raw/` 中的文件被删除，生成清理 prompt 让 Agent 处理对应的 wiki 页面
6. **lint** —— 自动对变更文件运行完整性检查
7. **重建索引** —— 更新搜索引擎的倒排索引和 TF-IDF 数据
8. **审计** —— 将 prompt、stdout、stderr 记录到 `.llm-wiki/runs/` 下
9. **git commit** —— lint 无错误时自动提交变更

> 可以指定单篇文件：`llm-wiki ingest raw/tech/articles/foo.md`

---

## 搜索

```bash
# 基础搜索 —— 返回 JSON 结果
llm-wiki query "tmux"
```

输出示例：

```json
[
  {
    "path": "wiki/general/concepts/tmux.md",
    "title": "tmux",
    "snippet": "tmux 是一个终端复用器...",
    "score": 0.85
  }
]
```

```bash
# 中文搜索
llm-wiki query "RAG 是什么"
```

搜索引擎支持中英文混合搜索（中文 unigram+bigram 分词），零外部依赖，基于倒排索引和 TF-IDF 打分。

```bash
# 带本地摘要的回答
llm-wiki query "tmux vs nohup" --answer
```

`--answer` 模式返回本地提取式答案，包含来源引用。

---

## 在 vault 下使用 Agent

Agent（如 pi、Claude Code）在 vault 目录下启动时，会自动读取 `AGENT*.md` 规则文件，理解 vault 的结构和操作规范。

```bash
# 进入 vault 目录
cd my-wiki

# 直接问问题 —— Agent 会查询 wiki 页面后综合回答
pi "nohup 怎么用？"

# 要求修改已有页面
pi "帮我把 tmux 的页面改详细一点"
```

Agent 会遵循 AGENT 规则文件中的行为规范：

- **raw/ 不可变** —— 绝不修改 raw/ 中的任何文件
- **永不删除 wiki 页面** —— 过时页面标记 `status: deprecated`
- **交叉引用** —— 使用 `[[wikilink]]` 格式，首次出现时链接
- **矛盾处理** —— 发现矛盾时用 blockquote 标注，不删除旧内容
- **每次操作更新 index 和 log**

---

## 诊断

检查 vault 环境是否就绪：

```bash
# Markdown 格式报告
llm-wiki doctor
```

输出示例：

```
# Doctor Report

## git
- ✅ Git repository initialized
- ✅ No uncommitted changes

## Config
- ✅ .llm-wiki/config.json found
- ✅ Domain "general" structure OK
- ℹ️ No agent command configured

## Index
- ✅ Search index exists (5 pages indexed)
```

```bash
# JSON 格式
llm-wiki doctor --json
```

`doctor` 检查的项目：

- **git** —— 仓库状态、是否有未提交变更
- **config** —— 配置文件完整性、域配置是否正确
- **agent** —— Agent 命令是否可执行
- **index** —— 搜索引擎索引是否存在、是否与 wiki 页面同步
- **路径** —— raw/ 和 wiki/ 目录是否存在

---

## 检查完整性

```bash
# 只检查变更文件（默认）
llm-wiki lint
```

```bash
# 全量检查
llm-wiki lint --full
```

```bash
# JSON 格式输出
llm-wiki lint --json
```

`lint` 检查清单（分三级）：

### P0 — 数据完整性

- 必填 frontmatter 字段是否齐全
- `sources` 路径指向的 raw 文件是否存在
- `source_count` 是否与 sources 列表长度一致
- `related` 路径指向的 wiki 文件是否存在

### P1 — 知识图谱健康

- 孤立页面（无其他页面引用）
- 高频引用但无独立页面（≥3 处提及但没有自己的页面）
- 跨域孤立（标注多域但只在单域有链接）
- 概念膨胀（单个概念页超过 3000 字）

### P2 — 内容质量

- Stub 页面（创建超过 7 天的草稿）
- 页面间矛盾（新来源推翻旧结论）
- 过时检查（confidence: low 且 30 天未更新）
- raw/ 中未摄入的文件
- 缺失页面（被 `[[引用]]` 但不存在）

---

## 发布到 Astro

将 public wiki 页面导出为 Astro 内容文件，用于搭建公开知识库站点。

### 配置输出目录

编辑 `.llm-wiki/config.json`：

```json
{
  "publish": {
    "out": "../astro-site/src/content"
  }
}
```

### 执行发布

```bash
# 实际发布
llm-wiki publish
```

```bash
# 预览（只显示会写入哪些文件）
llm-wiki publish --dry-run
```

输出示例：

```
Would publish vault to ../astro-site/src/content
Files:
- ../astro-site/src/content/general/concepts/tmux.md
- ../astro-site/src/content/general/concepts/nohup.md
```

```bash
# 清理过期文件（移除已删除页面对应的 Astro 文件）
llm-wiki publish --clean
```

### 发布规则

- 只发布 frontmatter 中 `published: true` 或未设置 `published` 字段的页面
- `visibility: private` 的页面不会被发布
- 文件名和目录结构保持与 wiki/ 一致
- `--clean` 会删除 Astro 输出目录中不再对应的过期文件

---

## 下一步

- [命令参考](../reference/commands.md) — 完整命令和选项
- [配置说明](../reference/configuration.md) — `.llm-wiki/config.json` 完整配置
- [Agent 配置](../guide/agent-config.md) — 配置各种 LLM Agent
- [架构说明](../development/architecture.md) — 项目架构设计
- [搜索引擎设计](../development/search-engine.md) — TF-IDF 搜索引擎实现细节