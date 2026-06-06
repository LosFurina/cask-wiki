# 本地搜索引擎设计

**Date**: 2026-06-06
**Status**: Draft

## 目标

为 `llm-wiki query` 提供一个纯 TypeScript、零新依赖的本地搜索引擎，替代现有的子串匹配。

## 分词方案

### 中英文统一 token 化

```
输入文本 → 按字符类型分段 → 按语言规则处理 → 合并 term 列表
```

字符类型检测：

| Unicode 区间 | 类型 | 处理方式 |
|---|---|---|
| `\u4e00-\u9fff` （CJK Unified） | 中文 | unigram + bigram |
| `\u3040-\u309f`（平假名）等 | 其他亚洲语言 | 同上（保守处理） |
| `a-zA-Z` | 英文 | 小写，原词 |
| `0-9` | 数字 | 原样保留 |
| 其余（标点、空格等） | 分隔符 | 跳过，作为分段边界 |

### 中文处理

```
"机器学习是不"
  → 分段: ["机器学习是不"]
  → unigram: ["机", "器", "学", "习", "是", "不"]
  → bigram:  ["机器", "器学", "学习", "习是", "是不"]
  → 合并:    ["机", "器", "学", "习", "是", "不", "机器", "器学", "学习", "习是", "是不"]
```

### 英文处理

```
"Transformer architecture"
  → 分段: ["Transformer", " ", "architecture"]
  → 小写化: ["transformer", "architecture"]
  → 原词保留
```

### 混合文本处理

```
"Transformer架构详解"
  → 按 LATIN/CJK 边界分段: ["Transformer", "架构详解"]
  → 英文: ["transformer"]
  → 中文: unigram: ["架", "构", "详", "解"]  bigram: ["架构", "构详", "详解"]
  → 合并: ["transformer", "架", "构", "详", "解", "架构", "构详", "详解"]
```

## 索引结构

### 文件存储

缓存在 `.llm-wiki/search-index.json`：

```typescript
interface SearchIndex {
  version: number;
  
  // 倒排表: term → docId → { tf: term频率 }
  postings: Record<string, Record<string, { tf: number }>>;
  
  // 文档存储: docId → 元信息
  docStore: Record<string, {
    path: string;        // 如 wiki/general/concepts/rag.md
    title: string;       // frontmatter 标题
    length: number;      // 文档总 term 数（用于 TF 归一化）
  }>;
  
  // 缓存失效: 文件 -> mtime
  fileStats: Record<string, { mtime: number; size: number }>;
  
  // 元信息
  totalDocs: number;
  builtAt: number;        // 构建时间戳
}
```

### 构建流程

```
buildIndex(root):
  1. 扫描 wiki/**/*.md（排除 managementPages）
  2. 对每个文件：读内容 → 去 frontmatter → tokenizer → 统计 term 频率
  3. 构建倒排表 + docStore
  4. 记录 fileStats（mtime + size）
  5. 写入 .llm-wiki/search-index.json
```

### 查询流程

```
search(root, queryText):
  1. tokenizer(queryText) → query terms
  2. 检查缓存是否过期（fileStats vs 实际文件 mtime）
     → 过期则 rebuildIndex
     → 未过期则 loadIndex
  3. 对每个 query term：查 postings → 收集命中文档
  4. TF-IDF 打分：
     - TF = termFreq / docLength
     - IDF = log(totalDocs / docsWithTerm)
     - score = Σ(TF * IDF) for each query term
  5. 按 score 降序排列
  6. 取 top 20，对每个文件读正文取 snippet
  7. 返回
```

### snippet 提取

不存全文到索引，只从命中文件读取正文，找包含最多 query term 的行。

## TF-IDF 评分

```typescript
function score(doc: DocInfo, postings: Map<string, Posting>, queryTerms: string[]): number {
  let total = 0;
  for (const term of queryTerms) {
    const posting = postings.get(term)?.get(doc.docId);
    if (!posting) continue;
    
    const tf = posting.tf / doc.length;           // 归一化 TF
    const idf = Math.log(totalDocs / docsWithTerm(term)); // IDF
    total += tf * idf;
  }
  return total;
}
```

## 缓存策略

- 缓存文件: `.llm-wiki/search-index.json`
- **双重触发**：
  1. `llm-wiki ingest` 完成后 → 主动重建索引（用户正常使用路径）
  2. `llm-wiki query` 前 → 扫 wiki/ 目录对比 mtime 做快速检查（兜底，防止手动编辑文件后索引过期）
- 重建策略：全量重建（个人 vault 约 200ms，增量索引复杂度不值得做）

## 文件改动

| 文件 | 改动 |
|------|------|
| `src/search.ts` | **新建**: Tokenizer、IndexBuilder、Searcher |
| `src/query.ts` | 重写为调用 search 模块，去掉 agentSynthesizeQuery |
| `src/cli.ts` | 去掉 query 的 agent 合成模式 |
| `tests/search.test.ts` | **新建**: 分词、索引、查询测试 |
| `tests/query.test.ts` | 更新为使用新 search 模块 |

## 性能预期

| 操作 | 估算 |
|------|------|
| 500 文件首次建索引 | ~200-500ms |
| 从缓存加载 | ~50-100ms |
| 查询 + 排序 | ~1-5ms |
| 取 snippet（读 top 10） | ~5-10ms |
| 缓存文件体积 | ~10-15MB |
