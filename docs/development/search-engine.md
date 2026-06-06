# 搜索引擎设计

## 概述

`llm-wiki query` 的本地搜索引擎，纯 TypeScript 实现，零外部依赖。

## 分词（Tokenizer）

### 中英文混合 tokenization

输入文本按字符类型分段，分别处理：

| 字符类型 | Unicode 范围 | 处理方式 |
|---------|-------------|---------|
| CJK | `\u4e00-\u9fff` 等 | unigram + bigram |
| Latin | `A-Z a-z \u00c0-\u024f` | 小写 + 空格/标点分割 |
| Digit | `0-9` | 原词保留 |
| Other | 标点、空格等 | 作为分隔符丢弃 |

示例：

```
"Transformer架构详解"
  → 分段: ["Transformer", "架构详解"]
  → 英文: ["transformer"]
  → 中文: unigram: ["架", "构", "详", "解"]
           bigram:  ["架构", "构详", "详解"]
  → 合并: ["transformer", "架", "构", "详", "解", "架构", "构详", "详解"]
```

## 倒排索引（Inverted Index）

### 索引结构

```typescript
interface SearchIndex {
  version: number;
  totalDocs: number;
  builtAt: number;
  postings: Record<string, Record<string, { tf: number }>>;
  // term       → docId   → term frequency
  docStore: Record<string, { path: string; title: string; length: number }>;
  fileStats: Record<string, { mtime: number; size: number }>;
}
```

### 缓存

- 文件：`.llm-wiki/search-index.json`
- 构建时机：`llm-wiki ingest` 完成后主动重建；`llm-wiki query` 前检查 mtime 兜底
- 全量重建（个人 vault ~200-500ms，增量索引复杂度不值得做）

## TF-IDF 评分

```typescript
function tfIdfScore(term, doc): number {
  const tf = termFreq / docLength;          // 归一化词频
  const idf = log((N + 1) / (df + 1)) + 1;  // 逆文档频率（平滑）
  return tf * idf;
}
```

- 查询词去重后，每个 term 的 TF × IDF 累加
- 罕见词（如 `tmux`）IDF 高，常见词（如 `the`）IDF 低
- 文档内出现次数越多 TF 越高

## 性能

| 操作 | 估算 |
|------|------|
| 500 文件首次建索引 | ~200-500ms |
| 从缓存加载 | ~50-100ms |
| 单次查询 | ~1-5ms |
| 缓存文件体积 | ~10-15MB（500 文件量级） |

## 设计文档

完整设计过程见 `docs/designs/2026-06-06-search-engine-design.md`