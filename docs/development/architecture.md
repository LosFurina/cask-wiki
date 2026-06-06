# 架构说明

## 模块概览

```
src/
├── cli.ts              # CLI 入口，命令解析 + 分发
├── init.ts             # vault 初始化（目录结构 + scaffold）
├── scaffold.ts         # 内容生成器（AGENT 文件 / wiki 管理页 / README）
├── domains.ts          # 域输入工具（CLI 参数解析 + 交互式 readline）
├── agent.ts            # Agent 集成（prompt 生成 + shell runner）
├── search.ts           # 搜索引擎（tokenizer + 倒排索引 + TF-IDF）
├── query.ts            # 搜索封装（search 模块的薄封装）
├── lint.ts             # vault 完整性检查 + Markdown 报告格式化
├── publish.ts          # Astro 导出（wikilink 重写 + relations.json）
├── doctor.ts           # 环境诊断
├── answer.ts           # 本地摘要问答
├── runs.ts             # ingest 审计日志
├── progress.ts         # 进度报告器
├── config.ts           # 配置读写
├── git.ts              # Git 操作（init / status / commit）
├── schema.ts           # Zod frontmatter 校验
├── slug.ts             # URL slug 生成
├── diagnostics.ts      # 诊断类型定义
└── paths.ts            # 路径工具
```

## 数据流

### ingest 流程

```
用户放入 raw/*.md
  ↓
llm-wiki ingest
  ↓
git status 检测变更 + 已删除文件
  ↓
串行处理每个文件：
  prepareIngestTask() → 生成 prompt → Agent 执行
  → Agent 写 wiki 页面（sources/concepts/entities/...）
  → 更新 index/log/hot
  ↓
同时处理已删除的 raw 文件：
  prepareRemoveTask() → 生成清理 prompt → Agent 执行
  → Agent 更新/废弃相关 wiki 页面
  ↓
lint（changed-scope）
  ↓
重建搜索引擎索引
  ↓
审计日志（.llm-wiki/runs/）
  ↓
git commit
```

### query 流程

```
llm-wiki query "关键词"
  ↓
tokenizer(query) → ["关键", "词"]
  ↓
检查 .llm-wiki/search-index.json 是否最新
  ↓
加载倒排索引
  ↓
TF-IDF 打分 → 排序 → top 20
  ↓
取 snippet → 返回 JSON
```

### publish 流程

```
llm-wiki publish
  ↓
扫描 wiki/**/*.md
  ↓
过滤：published=true + visibility=public
  ↓
重写 Obsidian [[wikilink]] → Astro /wiki/slug/
  ↓
生成 relations.json（related/backlinks/sources）
  ↓
写入输出目录
```

## 技术栈

- TypeScript（ES2022）
- 运行时依赖：fast-glob、gray-matter、zod
- 零外部搜索引擎依赖
- 测试：vitest