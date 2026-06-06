# Init + Scaffold Upgrade Design

**Date**: 2026-06-06
**Status**: Draft

## Motivation

Current `llm-wiki init` creates a single-domain vault with minimal AGENT files. The goal is to match the feature set from the `llm-wiki-init` reference implementation:

- Multi-domain support (interactive + CLI args)
- Rich AGENT files (full schemas, workflows, writing rules)
- README.md generation
- wiki management pages (index, log, hot with proper templates)
- wiki/maps/dashboard.md (Dataview queries)
- templates/web-clipper.md
- Tag system generation per-domain

## Architecture

Split into two layers:

```
initVault(root, domains?)
  ├── mkdir structure (shared + per-domain)  ← 已有逻辑
  ├── ensureGitRepository(root)              ← 已有逻辑
  └── scaffoldFiles(root, domains)           ← 新增，可独立测试

scaffoldFiles(root, domains)
  ├── generate AGENT.md
  ├── generate AGENT-schema.md
  ├── generate AGENT-workflows.md
  ├── generate AGENT-writing.md (+ tags)
  ├── generate README.md
  ├── generate wiki/index.md (per-domain sections)
  ├── generate wiki/log.md (with initial entry)
  ├── generate wiki/hot.md (with initial state)
  ├── generate wiki/maps/dashboard.md (Dataview queries)
  ├── generate templates/web-clipper.md
  └── generate .llm-wiki/config.json (updated with domains)

readDomains(argv): string[]
  ├── if --domains arg provided → parse and return
  └── if no arg → readline interaction
```

## Domain Input Format

Both `--domains` and interactive input use the same schema:

```text
tech: 技术学习，编程、架构、工具链
work: 工作，项目管理、方案设计
```

Parsed into `Array<{ id: string; name: string; description: string }>`.

Default when user skips: `[{ id: "general", name: "通用", description: "通用知识库" }]`

## Scaffold File Details

### AGENT.md

Based on `AGENT-template-spec.md` structure:
- Identity section (fixed)
- Module table (fixed, 4 files)
- Session continuity (fixed, hot.md read/write rules)
- Multi-domain table (dynamic, per user domains)
- Directory tree (dynamic)
- Domain detection rules (fixed)
- Cross-domain linking rules (fixed)
- Core safety rules (fixed)
- Evolution rules (fixed)
- Changelog initial entry

### AGENT-schema.md

Full copy from reference's `AGENT-schema.md`:
- Frontmatter field table
- 5 page type templates (entity/concept/source/comparison/map)

### AGENT-workflows.md

Full copy from reference's `AGENT-workflows.md`:
- Ingest workflow (1-5)
- Query workflow (1-5) with query-reflux rules
- Lint workflow (P0/P1/P2 checklists)
- Lint output format

### AGENT-writing.md

Two parts:
1. Writing rules (fixed, from reference's `AGENT-writing-fixed.md`)
2. Tag system (dynamic, 6-10 tags per domain based on its description)

### wiki/index.md

Per-domain sections with emoji:

```markdown
## 📚 技术学习 (`tech`)

_暂无内容。_

---

## 💼 工作 (`work`)

_暂无内容。_

---
```

### wiki/log.md

Structured log with initial entry:

```markdown
---
type: log
title: "操作日志"
updated: 2026-06-06
---

# Wiki 操作日志

## [2026-06-06] init | 知识库初始化

- 操作: 创建知识库目录结构 + 规则文件 + 模板
- 域: tech, work, life
- 状态: 知识库就绪，等待首次 ingest
```

### wiki/hot.md

Session hot cache template with initial state.

### wiki/maps/dashboard.md

Dataview queries per domain:

```dataview
TABLE type, title, updated, confidence
FROM "wiki/tech"
SORT updated DESC
LIMIT 10
```

Plus global sections: cross-domain pages, all sources, stubs, tags.

### templates/web-clipper.md

Obsidian Web Clipper template with `{{variables}}`.

## Implementation Plan

1. Create `src/init.ts` — refactor `initVault` to accept domains, add `readDomains` with readline
2. Create `src/scaffold.ts` — new module with `scaffoldFiles` function
3. Create templates for AGENT files, wiki pages, dashboard, web-clipper
4. Update `src/cli.ts` — add `--domains` flag to init command
5. Update existing tests to cover multi-domain and scaffold
6. Add new tests for scaffold module and readline interaction

## Files Changed

| File | Change |
|------|--------|
| `src/init.ts` | Refactor: add domains param, add readDomains(), delegate to scaffold |
| `src/scaffold.ts` | **New**: scaffoldFiles() + all generators |
| `src/cli.ts` | Add `--domains` flag handling |
| `tests/init.test.ts` | Update for multi-domain |
| `tests/scaffold.test.ts` | **New**: test scaffold output |
| `templates/` | Populate with content |

## Open Questions

None at this point — design approved via conversation.
