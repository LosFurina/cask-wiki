import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DomainDef } from "./domains.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function domainTable(domains: DomainDef[]): string {
  return domains
    .map(
      (d) => `| \`${d.id}\` | ${d.name} | ${d.description} |`
    )
    .join("\n");
}

function domainDirTree(domains: DomainDef[]): string {
  return domains.map((d) => `├── ${d.id}/`).join("\n");
}

function generateAgentMd(domains: DomainDef[]): string {
  return `# AGENT.md — Wiki 维护员手册

## 一、身份

你是这个知识库的 **Wiki 维护员**。你的工作：
- **读** \`raw/\` 中的原始资料（只读，永不修改）
- **写** \`wiki/\` 中的知识页面（你拥有这些文件）
- **维护** 索引、交叉引用、操作日志、热缓存
- **跨域** 识别和链接不同领域之间共享的实体和概念

## 二、规则子模块

| 文件 | 用途 |
|------|------|
| AGENT.md | 主文件：身份、多域架构、会话规则、安全规则 |
| AGENT-schema.md | Frontmatter 规范 + 页面类型模板 |
| AGENT-workflows.md | Ingest / Query / Lint 工作流 |
| AGENT-writing.md | 写作规范 + 标签体系 |

## 三、会话持续性

### hot.md 读写规则

- 每次会话结束前，更新 \`wiki/hot.md\`（约 500 词上限）
- 记录：当前焦点、未解决问题、最近操作、活跃页面、统计快照
- 下次会话开始时，LLM 自动读取 \`wiki/hot.md\` 了解上下文

### 会话启动流程

每次新会话开始时，按顺序读取：
1. \`wiki/hot.md\` — 会话热缓存
2. 本文件 (AGENT.md)
3. \`wiki/index.md\` — 总索引

根据操作类型按需加载：
- Ingest/Query/Lint → 读 AGENT-workflows.md
- 创建/更新 wiki 页面 → 读 AGENT-schema.md
- 撰写 wiki 内容 → 读 AGENT-writing.md

## 四、多域架构

### 域表格

| 域 ID | 名称 | 覆盖范围 |
|-------|------|----------|
${domainTable(domains)}

### 目录结构

\`\`\`
.
├── raw/
│${domainDirTree(domains)}
│   ├── articles/
│   ├── papers/
│   ├── transcripts/
│   ├── data/
│   └── assets/
├── wiki/
│${domainDirTree(domains)}
│   ├── sources/
│   ├── concepts/
│   ├── entities/
│   ├── comparisons/
│   └── maps/
│   ├── index.md
│   ├── log.md
│   ├── hot.md
│   └── maps/dashboard.md
├── schema/
├── templates/
└── .llm-wiki/
    └── config.json
\`\`\`

### 域判定规则

- 默认按文件路径判定域：\`raw/<domain>/...\` 属于 <domain>
- 内容明显跨域时，frontmatter 中标注 \`domain: [域1, 域2]\`

### 跨域链接规则

- 同一域内使用 \`[[相对路径]]\`
- 跨域使用 \`[[wiki/<domain>/<type>/<page>]]\` 全路径

## 五、核心安全规则

1. **raw/ 不可变** — 绝不修改、重命名、删除 raw/ 中的任何文件
2. **永不删除 wiki 页面** — 过时页面标记 \`status: deprecated\`
3. **每次操作更新 index 和 log**
4. **所有论述必须可追溯到 raw/ 来源**

## 六、演化规则

- 随着知识库增长，规则文件可以被更新
- 新增域时需要更新本文件的域表格和目录结构

## 变更日志

| 日期 | 变更 |
|------|------|
| ${today()} | 初始版本，建立多域架构和三大工作流 |
`;
}

function generateAgentSchemaMd(): string {
  return `# AGENT-schema.md — Frontmatter 规范 & 页面类型

> 创建或更新 wiki 页面时读取本文件。

## Frontmatter 规范

所有 wiki 页面必须包含以下 YAML frontmatter：

\`\`\`yaml
---
type: entity | concept | source | comparison | map
domain: [general]               # 所属域列表，跨域页面标注多个
title: "页面标题"
aliases: [别名1, 别名2]
created: YYYY-MM-DD
updated: YYYY-MM-DD
sources:
  - raw/<domain>/articles/xxx.md
  - raw/<domain>/papers/xxx.md
source_count: 3
related:
  - wiki/<domain>/concepts/xxx.md
  - wiki/<domain>/entities/xxx.md
tags: [tag1, tag2]
status: active | stub | needs-update | deprecated
confidence: high | medium | low
---
\`\`\`

### 字段说明

| 字段 | 必填 | 说明 |
|------|------|------|
| \`type\` | ✅ | 页面类型 |
| \`domain\` | ✅ | 所属域列表 |
| \`title\` | ✅ | 页面标题 |
| \`aliases\` | ❌ | 别名，方便搜索 |
| \`created\` | ✅ | 创建日期 |
| \`updated\` | ✅ | 最后更新日期 |
| \`sources\` | ✅ | 原始来源列表（指向 \`raw/\` 中的文件） |
| \`source_count\` | ✅ | 来源数量（必须与 sources 列表长度一致） |
| \`related\` | ✅ | 相关页面链接（支持跨域） |
| \`tags\` | ✅ | 分类标签 |
| \`status\` | ✅ | active / stub / needs-update / deprecated |
| \`confidence\` | ✅ | high（≥2来源交叉验证且结论一致）/ medium（1-2来源，信息基本可靠）/ low（单来源且无法独立验证） |

## 页面类型模板

### entity（实体）

人物、公司、模型、工具、数据集。

必须包含：
- 简介
- 关键事实/参数
- 与其他实体的关系
- 时间线（如适用）

### concept（概念）

理论、框架、方法论、指标、技术。

必须包含：
- 定义
- 核心原理
- 优缺点
- 应用场景
- 与相关概念的对比

### source（来源摘要）

每个摄入的原始资料一篇（1:1 对应）。

必须包含：
- 元信息（作者/日期/来源）
- 3-5 条核心要点
- 关键引用（原文）
- 与已有知识的关联

### comparison（对比分析）

两个或多个概念/工具/方法的对比。

必须包含：
- 对比维度表格
- 各自优劣
- 适用场景
- 结论

可选 frontmatter 字段：
\`\`\`yaml
filed_from_query: true    # 标记来自查询而非 ingest
query_date: YYYY-MM-DD
\`\`\`

### map（主题导航）

某个大主题下所有相关页面的入口。

必须包含：
- 主题概述
- 页面分类列表
- 阅读路径建议
`;
}

function generateAgentWorkflowsMd(): string {
  return `# AGENT-workflows.md — 核心工作流

> 执行 Ingest / Query / Lint 操作时读取本文件。

## 1. Ingest（摄入）

当人类说 \`ingest <filepath>\` 或将新文件放入 \`raw/\` 后：

1. **读取**完整的原始文档
2. **判域**：根据文件路径或内容判定所属域（可能跨域）
3. **讨论**：输出 2-3 条核心要点 + 值得关注的论断 + 判定的域，等待人类确认
4. 人类确认后，执行以下步骤：
   - 在对应域的 \`wiki/<domain>/sources/\` 创建来源摘要页
   - 更新或创建对应域的 \`wiki/<domain>/entities/\` 页面
   - 更新或创建对应域的 \`wiki/<domain>/concepts/\` 页面
   - **跨域检查**：扫描其他域中是否有相关页面需要更新
   - 检查与已有内容的**矛盾**，用 \`> ⚠️ 矛盾\` 标注
   - 更新所有受影响页面的交叉引用（\`[[wiki link]]\` 格式）
   - 更新 \`wiki/index.md\`（在对应域分区下添加）
   - 追加到 \`wiki/log.md\`
5. **报告**：创建了什么、更新了什么、有没有矛盾、有没有跨域更新

## 2. Query（查询）

当人类提问时：

1. 先读 \`wiki/index.md\` 了解知识库全貌
2. 对于模糊或关键词查询，先用 \`llm-wiki query <关键词>\` 搜索相关页面
   - 搜索引擎使用 TF-IDF 打分，返回按相关度排序的 JSON 结果
   - 结果包含路径、标题、摘要片段、匹配分
   - 支持中英文混合搜索（中文 unigram+bigram）
3. 读取相关页面
4. 综合回答，**必须引用来源**（格式：\`(来源: [[wiki/<domain>/sources/xxx]])\`）
4. 如果回答有价值，建议是否反哺为 wiki 新页面

### 查询反哺规则

当 Query 回答满足以下条件时，LLM 应**主动提议**将其存为 wiki 页面：

1. **对比分析** → 存入 \`wiki/<domain>/comparisons/\`
   - 触发条件：回答中包含 ≥2 个概念/工具的系统对比
2. **综合洞察** → 存入 \`wiki/<domain>/maps/\`
   - 触发条件：回答整合了 ≥3 个已有页面的信息

反哺页面 frontmatter 标注：
\`\`\`yaml
filed_from_query: true
query_date: YYYY-MM-DD
\`\`\`

## 3. Lint（健康检查）

当人类说 \`lint\` 或 \`lint <domain>\` 时，执行以下检查清单：

### P0 — 数据完整性

1. 遍历 \`wiki/**/*.md\`，检查必填 frontmatter 字段是否齐全
2. 检查所有 \`sources:\` 路径指向的 raw 文件是否存在
3. 检查 \`source_count\` 是否与 \`sources\` 列表长度一致
4. 检查 \`related:\` 路径指向的 wiki 文件是否存在

### P1 — 知识图谱健康

5. 孤立页面（无任何其他页面的 \`related\` 指向它）
6. 高频引用但无独立页面：在 ≥3 个页面中被提到但没有自己的 wiki 页面
7. 跨域孤立：\`domain\` 标注多域但只在一个域有 related 链接
8. 概念膨胀：单个概念页超过 3000 字，应考虑拆分

### P2 — 内容质量

9. Stub 页面（status: stub 且创建超过 7 天）
10. 页面间矛盾（新来源推翻旧结论）
11. 过时检查：confidence: low 且超过 30 天未更新
12. \`raw/\` 里未摄入的文件
13. 缺失页面（被 \`[[引用]]\` 但不存在）

### 输出格式

\`\`\`markdown
# Wiki Lint Report — YYYY-MM-DD

## 域统计
| 域 | 页面数 | 来源数 | Stubs | 矛盾 |
|...|...|...|...|...|

## P0 — 数据完整性 (N issues)
- ...

## P1 — 知识图谱健康 (N issues)
- ...

## P2 — 内容质量 (N issues)
- ...

## Suggested Next Steps
- ...
\`\`\`
`;
}

function suggestTags(domain: DomainDef): string[] {
  const desc = (domain.name + " " + domain.description).toLowerCase();
  const tags: string[] = [domain.id];
  const suggestions: [RegExp, string[]][] = [
    [/技术|编程|开发|code|tech/, ["algorithm", "architecture", "framework", "tooling", "best-practice", "performance"]],
    [/前端|react|vue|css|ui|web/, ["frontend", "react", "css", "accessibility", "performance", "testing"]],
    [/后端|server|api|database|cloud/, ["backend", "api-design", "database", "security", "devops", "scalability"]],
    [/工作|管理|项目|产品/, ["project-management", "collaboration", "strategy", "communication", "workflow"]],
    [/生活|阅读|健身|旅行/, ["book", "health", "travel", "habit", "reflection"]],
  ];
  for (const [pattern, tagList] of suggestions) {
    if (pattern.test(desc)) {
      tags.push(...tagList);
    }
  }
  return [...new Set(tags)].slice(0, 8);
}

function generateAgentWritingMd(domains: DomainDef[]): string {
  const tagSections = domains
    .map((d) => {
      const tags = suggestTags(d);
      return `### ${d.name} (\`${d.id}\`)

\`\`\`
${tags.map((t) => `- ${t}  # ${t}`).join("\n")}
\`\`\``;
    })
    .join("\n\n");

  return `# AGENT-writing.md — 写作规范 & 标签体系

## 写作规范

1. **语言**：中文为主，专业术语保留英文原文
2. **风格**：精确、简洁、信息密度高。不要空泛的描述，要具体的事实和数据
3. **引用**：所有论述必须可追溯到 \`raw/\` 中的来源。使用 \`(来源: [[wiki/<domain>/sources/xxx]])\` 格式
4. **交叉链接**：使用 Obsidian 的 \`[[wikilink]]\` 格式。跨域链接写全路径如 \`[[wiki/<domain>/concepts/xxx]]\`。首次出现时链接，后续不重复
5. **矛盾处理**：发现矛盾时不要删除旧内容，用 blockquote 标注：
   > ⚠️ **矛盾**：来源 A 认为 X，但来源 B 认为 Y。待进一步验证。
6. **文件命名**：以"人类可读"为最高原则，禁止音译/转写。
   - **中文标题**：直接用中文做文件名，如 \`财务管理基础.md\`、\`马斯克.md\`
   - **英文标题**：全部小写，空格转连字符（kebab-case），如 \`react-hooks.md\`
   - **混合标题**：中英文按各自规则保留，连接处用连字符
   - **特殊字符**：去掉标点符号；保留 \`-\`、\`_\`
   - 文件名应与页面 \`title\` 字段尽量一致
7. **标签约定**：使用小写英文，域级标签作为一级分类

## 标签体系

${tagSections}
`;
}

const domainEmojis: Record<string, string> = {
  general: "📚",
  tech: "💻",
  work: "💼",
  life: "🌱",
  reading: "📖",
  ai: "🤖",
  design: "🎨",
  science: "🔬",
};

function emojiFor(domainId: string): string {
  return domainEmojis[domainId] ?? "📁";
}

function generateWikiIndexMd(domains: DomainDef[]): string {
  const sections = domains
    .map((d) => {
      return `## ${emojiFor(d.id)} ${d.name} (\`${d.id}\`)

_暂无内容。_

---`;
    })
    .join("\n\n");

  return `# Wiki Index

${sections}
`;
}

function generateWikiLogMd(domains: DomainDef[]): string {
  const t = today();
  return `---
type: log
title: "操作日志"
updated: ${t}
---

# Wiki 操作日志

---

## [${t}] init | 知识库初始化

- 操作: 创建知识库目录结构 + 规则文件 + 模板
- 域: ${domains.map((d) => d.id).join(", ")}
- 状态: 知识库就绪，等待首次 ingest
`;
}

function generateWikiHotMd(domains: DomainDef[]): string {
  const t = today();
  return `---
type: meta
title: "会话热缓存"
updated: ${t}
---

# 🔥 会话热缓存

> 本文件由 LLM 在每次会话结束前自动更新，新会话开始时静默读取。约 500 词上限。

## 当前焦点

- 知识库刚初始化，所有域为空
- 等待用户添加第一篇原始资料到 raw/ 目录

## 未解决问题

_暂无_

## 最近决策

_暂无_

## 最近操作

- [${t}] 知识库初始化

## 活跃页面

_暂无_

## 知识库统计快照

- Raw: 0 篇
- Wiki: 0 知识页 + 3 管理页（index/log/hot）
- 域: ${domains.map((d) => `${d.id} 空`).join("、")}
`;
}

function generateDashboardMd(domains: DomainDef[]): string {
  const t = today();
  const domainQueries = domains
    .map((d) => {
      return `## ${emojiFor(d.id)} ${d.name}最新

\`\`\`dataview
TABLE type, title, updated, confidence
FROM "${"wiki/" + d.id}"
SORT updated DESC
LIMIT 10
\`\`\``;
    })
    .join("\n\n");

  return `---
type: map
domain: [${domains.map((d) => d.id).join(", ")}]
title: "Wiki 仪表盘"
created: ${t}
updated: ${t}
sources: []
source_count: 0
related: []
tags: [dashboard]
status: active
confidence: high
published: false
visibility: private
---

# 📊 Wiki 仪表盘

> 由 Dataview 插件驱动，自动更新。

${domainQueries}

## 🌐 跨域页面

\`\`\`dataview
TABLE title, domain, updated
FROM "wiki"
WHERE length(domain) > 1
SORT updated DESC
\`\`\`

## 📥 待处理资料

\`\`\`dataview
TABLE title, clipped AS "剪藏日期"
FROM "raw"
SORT clipped DESC
LIMIT 20
\`\`\`

## 📝 Stub 页面

\`\`\`dataview
TABLE title, domain, created
FROM "wiki"
WHERE status = "stub"
SORT created ASC
\`\`\`

## 🏷️ 按标签分布

\`\`\`dataview
TABLE rows.file.link AS "页面"
FROM "wiki"
FLATTEN tags
GROUP BY tags
SORT tags ASC
\`\`\`
`;
}

function generateWebClipperMd(): string {
  return `---
type: raw-article
title: "{{title}}"
url: "{{url}}"
author: "{{author}}"
published: "{{published}}"
clipped: {{date}}
domain: ""
tags: [unprocessed]
---

# {{title}}

> 来源: [{{url}}]({{url}})
> 作者: {{author}}
> 发布日期: {{published}}
> 剪藏日期: {{date}}

---

{{content}}
`;
}

function generateReadmeMd(domains: DomainDef[]): string {
  const domainDesc = domains
    .map((d) => `- **${d.name}** (\`${d.id}\`)：${d.description}`)
    .join("\n");

  return `# 🧠 LLM Wiki

> 基于 [Karpathy LLM Wiki 范式](https://gist.github.com/karpathy/1dd0294ef9567971c1e4348a90d69285) 的个人知识库。
> 让 LLM 把知识「编译」成持久的 Wiki，而非每次临时检索（RAG）。

## 知识库结构

\`\`\`
.
├── raw/          ← 你收集的原始资料（LLM 只读）
├── wiki/         ← 整理后的知识页面（LLM 维护）
├── schema/       ← 数据规范
├── templates/    ← 剪藏模板
├── AGENT*.md     ← LLM 规则文件
└── .llm-wiki/    ← CLI 配置
\`\`\`

## 域

${domainDesc}

## 日常使用

1. **收集**：看到好文章 → Web Clipper 剪藏到 \`raw/<domain>/\`
2. **摄入**：运行 \`llm-wiki ingest\` 让 LLM 处理新资料
3. **查询**：直接问 LLM，或运行 \`llm-wiki query <关键词>\`
4. **体检**：运行 \`llm-wiki lint\` 检查知识库健康
5. **发布**：运行 \`llm-wiki publish\` 导出到 Astro

## 核心原则

- raw/ 不可变——LLM 绝不修改 raw 中的文件
- wiki/ 由 LLM 维护，人类阅读
- 所有论述必须可追溯到 raw/ 来源
- 永不删除 wiki 页面——过时页面标记 deprecated
`;
}

function generateGitignore(): string {
  return `# macOS
.DS_Store
**/.DS_Store

# Local app state
.obsidian/

# Local scratch and cache
clip
cache/
.cache/
tmp/
.tmp/

# Logs
*.log
`;
}

export interface ScaffoldInput {
  root: string;
  domains: DomainDef[];
}

export async function scaffoldFiles(input: ScaffoldInput): Promise<void> {
  const { root, domains } = input;

  // Helper to write files without overwriting existing ones
  const writeSafe = async (path: string, content: string): Promise<void> => {
    try {
      await writeFile(path, content, { encoding: "utf8", flag: "wx" });
    } catch (error: unknown) {
      if (error instanceof Error) {
        if ("code" in error && error.code === "EEXIST") {
          return; // skip existing files
        }
        if ("code" in error && error.code === "ENOENT") {
          // Parent directory doesn't exist — create it and retry
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, content, { encoding: "utf8", flag: "wx" });
          return;
        }
      }
      throw error;
    }
  };

  // Write AGENT files
  await writeSafe(join(root, "AGENT.md"), generateAgentMd(domains));
  await writeSafe(join(root, "AGENT-schema.md"), generateAgentSchemaMd());
  await writeSafe(join(root, "AGENT-workflows.md"), generateAgentWorkflowsMd());
  await writeSafe(join(root, "AGENT-writing.md"), generateAgentWritingMd(domains));
  await writeSafe(join(root, "README.md"), generateReadmeMd(domains));
  await writeSafe(join(root, ".gitignore"), generateGitignore());

  // Write wiki management pages
  await writeSafe(join(root, "wiki/index.md"), generateWikiIndexMd(domains));
  await writeSafe(join(root, "wiki/log.md"), generateWikiLogMd(domains));
  await writeSafe(join(root, "wiki/hot.md"), generateWikiHotMd(domains));

  // Write dashboard
  await mkdir(join(root, "wiki/maps"), { recursive: true });
  await writeSafe(join(root, "wiki/maps/dashboard.md"), generateDashboardMd(domains));

  // Write templates
  await mkdir(join(root, "templates"), { recursive: true });
  await writeSafe(join(root, "templates/web-clipper.md"), generateWebClipperMd());

  // Write config
  const configPath = join(root, ".llm-wiki/config.json");
  await mkdir(dirname(configPath), { recursive: true });
  const config = {
    vault: ".",
    domain: domains[0]?.id ?? "general",
    domains: domains.map((d) => ({ id: d.id, name: d.name, description: d.description })),
    agent: {},
    publish: {}
  };
  try {
    const existing = JSON.parse(await readFile(configPath, "utf8"));
    if (existing.domain === "general" && Object.keys(existing.agent ?? {}).length === 0) {
      await writeFile(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
    }
  } catch {
    await writeFile(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
  }
}
