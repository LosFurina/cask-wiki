# Query + Lint + Ingest 升级设计

**Date**: 2026-06-06
**Status**: Draft

## 1. Query 综合回答

### 现状
`llm-wiki query <text>` 在本地 wiki 页面中做子串匹配，返回 JSON 结果。

### 改动
增加 Agent 合成模式。流程：

```
llm-wiki query <text>
  ↓
查询本地 wiki 页面（文本搜索，现有逻辑）
  ↓
如果配置了 agent.command：
  → 生成合成 prompt，告诉 Agent：
     1. 用户的问题是 <text>
     2. 本地搜索找到了 N 个相关页面：<路径列表>
     3. 读取相关页面，综合回答
     4. 必须引用来源 (来源: [[wiki/<domain>/sources/xxx]])
     5. 如果回答是对比分析(≥2概念/工具)或综合洞察(≥3页面)，建议存为 wiki 页面
  → 通过 AgentRunner 执行
  → 返回 Agent 输出
  ↓
如果未配置 agent.command：
  → 退回当前 JSON 搜索模式
```

### CLI 接口
```bash
llm-wiki query <text>             # 有 agent.command → Agent 合成，否则 JSON 搜索
llm-wiki query --json <text>      # 强制 JSON 搜索模式
```

### 文件改动
- `src/query.ts` — 新增 `agentSynthesizeQuery()` 函数
- `src/cli.ts` — query 命令增加 Agent 执行逻辑

## 2. Lint Markdown 报告

### 现状
`llm-wiki lint` 输出纯 JSON 数组。

### 改动
默认输出格式化的 Markdown 报告，保留 `--json` 标志输出 JSON。

### 输出格式

```markdown
# Wiki Lint Report — 2026-06-06

## 域统计
| 域 | 页面数 | 来源数 | Stubs | 矛盾 |
|---|---|---|---|---|
| general | 3 | 1 | 0 | 0 |

## P0 — 数据完整性 (0 issues)
_无问题_

## P1 — 知识图谱健康 (2 issues)
- ⚠️ 孤立页面: wiki/general/concepts/foo.md
- ⚠️ 未摄入 raw 文件: raw/general/articles/new.md (warning)

## P2 — 内容质量 (0 issues)
_无问题_

## Summary
- Errors: 0
- Warnings: 2
```

### Diagnostic 分级
P0: severity === "error" 且 code 以 "schema." 或 "source.missing" 开头
P1: severity === "warning" 且 code 以 "related."、"wikilink."、"domain." 开头
P2: severity === "warning" 且 code 以 "raw." 开头

### CLI 接口
```bash
llm-wiki lint                 # 默认 → Markdown 报告
llm-wiki lint --json          # → JSON 输出（兼容现有用法）
```

### 文件改动
- `src/lint.ts` — 新增 `formatLintReport()` 函数
- `src/cli.ts` — lint 命令默认输出 Markdown，`--json` 输出 JSON

## 3. Ingest 确认步骤

### 现状
Ingest prompt 中，Agent 读完 raw 文件后直接进入创建页面步骤，不经人类确认。

### 改动
在 prompt 的 "extract 2-3 core takeaways" 之后加一个明确的人类确认步骤：

```text
3a. Extract 2-3 core takeaways and notable claims for your own working
    context.
3b. **输出要点给用户**，格式如下：

    ## 核心要点
    - 要点1
    - 要点2
    - 要点3

    ## 值得关注的论断
    - 论断1

    ## 判定的域
    <domain>

    **等待用户确认后再继续。**
    用户确认或修改后，再执行第4步（创建页面）。
```

### 交互逻辑
- CLI 输出 prompt 给 Agent → Agent 输出要点等待确认
- 如果 Agent 是通过 `ShellAgentRunner` 执行（非交互式 stdin pipe），跳过确认步骤
- 如果 Agent 代码没有实现等待，至少 prompt 中明确要求

### 文件改动
- `src/agent.ts` — 修改 `prepareIngestTask()` 的 prompt 文本

## 改动总览

| 文件 | 改动类型 |
|------|---------|
| `src/agent.ts` | 修改 prompt 文本，增加确认步骤 |
| `src/query.ts` | 新增 `agentSynthesizeQuery()` |
| `src/lint.ts` | 新增 `formatLintReport()` |
| `src/cli.ts` | lint 默认 Markdown、query Agent 模式 |
| `tests/query.test.ts` | 新增测试（如有时间） |
| `tests/lint.test.ts` | 更新 Markdown 输出断言 |
