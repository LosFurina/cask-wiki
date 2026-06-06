# 本地搜索引擎实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace substring matching in `llm-wiki query` with an inverted-index + TF-IDF search engine, supporting mixed Chinese/English with unigram+bigram tokenization.

**Architecture:** New `src/search.ts` module with Tokenizer, IndexBuilder, and Searcher classes. JSON cache in `.llm-wiki/search-index.json`. Cache rebuilt after ingest, verified before each query.

**Tech Stack:** TypeScript, 0 new dependencies.

---

### Task 1: Tokenizer — 中英文分词器

**Files:**
- Create: `src/search.ts`（Tokenizer 部分）

- [ ] **Step 1: Write character type detection and text segmentation**

```typescript
// src/search.ts

export function isCjk(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x4e00 && code <= 0x9fff)      // CJK Unified
      || (code >= 0x3040 && code <= 0x309f)        // Hiragana
      || (code >= 0x30a0 && code <= 0x30ff)        // Katakana
      || (code >= 0x3400 && code <= 0x4dbf);       // CJK Extension A
}

export function isLatin(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x41 && code <= 0x5a)             // A-Z
      || (code >= 0x61 && code <= 0x7a)             // a-z
      || (code >= 0xc0 && code <= 0x24f);           // Latin Extended
}

export function isDigit(char: string): boolean {
  const code = char.charCodeAt(0);
  return code >= 0x30 && code <= 0x39;
}

type CharType = "cjk" | "latin" | "digit" | "other";

function charType(char: string): CharType {
  if (isCjk(char)) return "cjk";
  if (isLatin(char)) return "latin";
  if (isDigit(char)) return "digit";
  return "other";
}
```

- [ ] **Step 2: Write segmenter — splits text by character type boundaries**

```typescript
// src/search.ts

export function segmentText(text: string): string[] {
  const segments: string[] = [];
  let current = "";
  let currentType: CharType | null = null;

  for (const char of text) {
    const type = charType(char);
    if (type === "other") {
      // Delimiter — flush current segment
      if (current) {
        segments.push(current);
        current = "";
      }
      currentType = null;
      continue;
    }
    if (currentType !== null && type !== currentType) {
      // Type changed — flush
      segments.push(current);
      current = "";
    }
    current += char;
    currentType = type;
  }
  if (current) segments.push(current);

  return segments;
}
```

- [ ] **Step 3: Write CJK tokenizer — unigram + bigram**

```typescript
// src/search.ts

export function tokenizeCjk(text: string): string[] {
  const tokens: string[] = [];
  for (let i = 0; i < text.length; i++) {
    tokens.push(text[i]); // unigram
  }
  for (let i = 0; i < text.length - 1; i++) {
    tokens.push(text.slice(i, i + 2)); // bigram
  }
  return tokens;
}
```

- [ ] **Step 4: Write English tokenizer — lowercase + split by whitespace/punct**

```typescript
// src/search.ts

export function tokenizeLatin(text: string): string[] {
  // Split by non-letter characters, lowercase, filter empty
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f]+/)
    .filter(Boolean);
}
```

- [ ] **Step 5: Write unified tokenizer — orchestrates the above**

```typescript
// src/search.ts

export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const segments = segmentText(text);

  for (const segment of segments) {
    if (segment.length === 0) continue;
    const type = charType(segment[0]);

    if (type === "cjk") {
      tokens.push(...tokenizeCjk(segment));
    } else if (type === "latin") {
      tokens.push(...tokenizeLatin(segment));
    } else if (type === "digit") {
      tokens.push(segment); // keep digits as-is
    }
  }

  return tokens;
}
```

- [ ] **Step 6: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/search.ts
git -c commit.gpgsign=false commit -m "feat: add mixed Chinese/English tokenizer (unigram+bigram)"
```

---

### Task 2: IndexBuilder + Searcher — 倒排索引和 TF-IDF

**Files:**
- Modify: `src/search.ts`（追加 IndexBuilder, Searcher）

- [ ] **Step 1: Define index types and buildIndex**

```typescript
// src/search.ts — append

import { readFile, readdir, stat, writeFile, mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import matter from "gray-matter";

export interface Posting {
  tf: number; // term frequency in this document
}

export interface DocInfo {
  path: string;
  title: string;
  length: number; // total terms in document (for TF normalization)
}

export interface SearchIndex {
  version: number;
  totalDocs: number;
  builtAt: number;
  postings: Record<string, Record<string, Posting>>;
  docStore: Record<string, DocInfo>;
  fileStats: Record<string, { mtime: number; size: number }>;
}

const MANAGEMENT_PAGES = new Set([
  "wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md",
]);

function docId(path: string): string {
  return "doc:" + path;
}

async function findWikiFiles(root: string): Promise<string[]> {
  async function walk(dir: string, relativeDir: string): Promise<string[]> {
    const entries: string[] = [];
    try {
      const dirEntries = await readdir(join(root, relativeDir), { withFileTypes: true });
      for (const entry of dirEntries) {
        const relPath = join(relativeDir, entry.name);
        if (entry.isDirectory()) {
          entries.push(...await walk(root, relPath));
        } else if (entry.isFile() && entry.name.endsWith(".md") && !MANAGEMENT_PAGES.has(relPath)) {
          entries.push(relPath);
        }
      }
    } catch {
      // directory doesn't exist
    }
    return entries;
  }
  return walk(root, "wiki");
}

export async function buildIndex(root: string): Promise<SearchIndex> {
  const start = Date.now();

  // Find wiki files
  const files = await findWikiFiles(root);

  // Collect file stats for cache invalidation
  const fileStats: SearchIndex["fileStats"] = {};
  for (const file of files) {
    try {
      const statResult = await stat(join(root, file));
      fileStats[file] = { mtime: statResult.mtimeMs, size: statResult.size };
    } catch {
      // skip
    }
  }

  // Build index
  const postings: SearchIndex["postings"] = {};
  const docStore: SearchIndex["docStore"] = {};

  for (const file of files) {
    const content = await readFile(join(root, file), "utf8");
    const parsed = matter(content);
    const body = parsed.content;
    const title = typeof parsed.data?.title === "string" ? parsed.data.title : file;

    // Tokenize body text only (not frontmatter)
    const tokens = tokenize(body);
    const id = docId(file);

    // Count term frequency
    const termFreq = new Map<string, number>();
    for (const token of tokens) {
      termFreq.set(token, (termFreq.get(token) ?? 0) + 1);
    }

    // Build postings
    for (const [term, tf] of termFreq) {
      if (!postings[term]) postings[term] = {};
      postings[term][id] = { tf };
    }

    // Doc store
    docStore[id] = {
      path: file,
      title,
      length: tokens.length,
    };
  }

  return {
    version: 1,
    totalDocs: files.length,
    builtAt: Date.now(),
    postings,
    docStore,
    fileStats,
  };
}
```

- [ ] **Step 2: Write cache load/save functions**

```typescript
// src/search.ts — append

const INDEX_CACHE_PATH = ".llm-wiki/search-index.json";

export async function saveIndex(root: string, index: SearchIndex): Promise<void> {
  const cacheDir = join(root, ".llm-wiki");
  await mkdir(cacheDir, { recursive: true });
  await writeFile(join(root, INDEX_CACHE_PATH), JSON.stringify(index), "utf8");
}

export async function loadIndex(root: string): Promise<SearchIndex | null> {
  try {
    const content = await readFile(join(root, INDEX_CACHE_PATH), "utf8");
    return JSON.parse(content) as SearchIndex;
  } catch {
    return null;
  }
}
```

- [ ] **Step 3: Write cache invalidation check**

```typescript
// src/search.ts — append

export async function isIndexStale(root: string, index: SearchIndex): Promise<boolean> {
  const files = await findWikiFiles(root);

  // Check if any file was added or removed
  const indexedFiles = new Set(Object.keys(index.fileStats));
  const currentFiles = new Set(files);
  if (indexedFiles.size !== currentFiles.size) return true;
  for (const f of files) {
    if (!indexedFiles.has(f)) return true;
  }

  // Check mtimes
  for (const file of files) {
    const cached = index.fileStats[file];
    if (!cached) return true;
    try {
      const statResult = await stat(join(root, file));
      if (statResult.mtimeMs !== cached.mtime || statResult.size !== cached.size) return true;
    } catch {
      return true;
    }
  }

  return false;
}
```

- [ ] **Step 4: Write TF-IDF searcher**

```typescript
// src/search.ts — append

export interface SearchResult {
  path: string;
  title: string;
  snippet: string;
  score: number;
}

function tfIdfScore(
  queryTerms: string[],
  docId: string,
  docInfo: DocInfo,
  postings: SearchIndex["postings"],
  totalDocs: number
): number {
  let total = 0;
  for (const term of queryTerms) {
    const termPostings = postings[term];
    if (!termPostings) continue;

    const posting = termPostings[docId];
    if (!posting) continue;

    // TF: normalized by doc length
    const tf = posting.tf / docInfo.length;

    // IDF: how many docs contain this term
    const docsWithTerm = Object.keys(termPostings).length;
    const idf = Math.log((totalDocs + 1) / (docsWithTerm + 1)) + 1;

    total += tf * idf;
  }
  return total;
}

function findSnippet(filePath: string, queryTerms: string[], snippetLines: number = 3): string {
  // Simple snippet: first N lines that contain any query term
  // For a richer snippet, could find the densest window
  try {
    // We'll read the file in the search function
    return ""; // placeholder, populated in search()
  } catch {
    return "";
  }
}

export async function search(root: string, queryText: string): Promise<SearchResult[]> {
  // Tokenize query
  const queryTerms = [...new Set(tokenize(queryText))]; // deduplicate
  if (queryTerms.length === 0) return [];

  // Load or build index
  let index = await loadIndex(root);
  if (!index || (await isIndexStale(root, index))) {
    index = await buildIndex(root);
    await saveIndex(root, index);
  }

  // Score documents
  const scores = new Map<string, number>();
  for (const docId of Object.keys(index.docStore)) {
    const docInfo = index.docStore[docId];
    const score = tfIdfScore(queryTerms, docId, docInfo, index.postings, index.totalDocs);
    if (score > 0) {
      scores.set(docId, score);
    }
  }

  // Sort by score descending
  const sorted = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20);

  // Enrich with snippet
  const results: SearchResult[] = [];
  for (const [docId, score] of sorted) {
    const docInfo = index.docStore[docId];
    const filePath = join(root, docInfo.path);
    let content = "";
    try {
      content = await readFile(filePath, "utf8");
    } catch {
      continue;
    }
    const body = content.replace(/^---[\s\S]*?\n---\n?/, "");
    const lines = body.split("\n");

    // Find best snippet line (one that contains most query terms)
    let bestLine = lines[0] ?? "";
    let bestCount = 0;
    for (const line of lines) {
      const lower = line.toLowerCase();
      const count = queryTerms.filter((t) => lower.includes(t)).length;
      if (count > bestCount) {
        bestCount = count;
        bestLine = line.trim();
      }
    }

    results.push({
      path: docInfo.path,
      title: docInfo.title,
      snippet: bestLine.slice(0, 200),
      score,
    });
  }

  return results;
}
```

- [ ] **Step 5: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/search.ts
git -c commit.gpgsign=false commit -m "feat: add inverted index builder, TF-IDF searcher, and JSON cache"
```

---

### Task 3: Rewrite query.ts — 使用搜索引擎替代子串匹配

**Files:**
- Modify: `src/query.ts`

- [ ] **Step 1: Replace query.ts with search engine wrapper**

```typescript
// src/query.ts — rewritten
import { search } from "./search.js";
import type { SearchResult } from "./search.js";

export type { SearchResult } from "./search.js";
export type QueryMatch = SearchResult;

export async function queryWiki(root: string, query: string): Promise<SearchResult[]> {
  return search(root, query);
}
```

- [ ] **Step 2: Remove agentSynthesizeQuery**

Delete the `agentSynthesizeQuery` function from `src/query.ts` since the agent synthesis mode is being removed.

- [ ] **Step 3: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors. If there are imports of `agentSynthesizeQuery` from cli.ts, fix those.

- [ ] **Step 4: Commit**

```bash
git add src/query.ts
git -c commit.gpgsign=false commit -m "refactor: query uses search engine, remove agent synthesis"
```

---

### Task 4: Update cli.ts — 去掉 query agent 模式，ingest 后重建索引

**Files:**
- Modify: `src/cli.ts`

- [ ] **Step 1: Remove agent synthesis from query handler**

In the query handler, remove the `config.agent?.command` check and the `agentSynthesizeQuery` call. Revert to pure JSON search output.

- [ ] **Step 2: Add index rebuild after successful ingest**

In the ingest handler, after successful commit, add a call to rebuild the search index:

```typescript
// After successful ingest and commit
import { buildIndex, saveIndex } from "./search.js";

const index = await buildIndex(root);
await saveIndex(root, index);
```

- [ ] **Step 3: Remove unused imports**

Remove `agentSynthesizeQuery` import and `ShellAgentRunner`/`type AgentRunner` if they were only used for query.

- [ ] **Step 4: Run compile check**

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 5: Run tests**

```bash
npx vitest run tests/cli.test.ts 2>&1 | tail -15
```

Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add src/cli.ts
git -c commit.gpgsign=false commit -m "refactor: remove query agent mode, rebuild index on ingest"
```

---

### Task 5: Tests for search module

**Files:**
- Create: `tests/search.test.ts`

- [ ] **Step 1: Write tokenizer tests**

```typescript
// tests/search.test.ts
import { describe, expect, it } from "vitest";
import { tokenize, tokenizeCjk, tokenizeLatin, segmentText, isCjk, isLatin } from "../src/search.js";

describe("tokenize", () => {
  it("tokenizes pure Chinese text", () => {
    const tokens = tokenize("机器学习");
    // unigrams
    expect(tokens).toContain("机");
    expect(tokens).toContain("器");
    expect(tokens).toContain("学");
    expect(tokens).toContain("习");
    // bigrams
    expect(tokens).toContain("机器");
    expect(tokens).toContain("器学");
    expect(tokens).toContain("学习");
  });

  it("tokenizes pure English text", () => {
    const tokens = tokenize("Transformer architecture");
    expect(tokens).toContain("transformer");
    expect(tokens).toContain("architecture");
    expect(tokens).not.toContain("Transformer"); // lowercase
  });

  it("tokenizes mixed Chinese-English text", () => {
    const tokens = tokenize("Transformer架构详解");
    expect(tokens).toContain("transformer");
    expect(tokens).toContain("架");
    expect(tokens).toContain("架构");
    expect(tokens).toContain("构");
    expect(tokens).toContain("详解");
  });

  it("handles digits", () => {
    const tokens = tokenize("GPT-4模型");
    expect(tokens).toContain("gpt");
    expect(tokens).toContain("4");
    expect(tokens).toContain("模");
    expect(tokens).toContain("型");
  });

  it("deduplicates via search() but tokenize returns all", () => {
    const tokens = tokenize("机器机器");
    // 2 chars × 2 unigrams + 1 bigram
    expect(tokens.filter((t) => t === "机器").length).toBeGreaterThanOrEqual(2);
  });
});

describe("segmentText", () => {
  it("splits Chinese and English segments", () => {
    const segments = segmentText("Hello世界");
    expect(segments).toEqual(["Hello", "世界"]);
  });

  it("treats punctuation as delimiters", () => {
    const segments = segmentText("hello.world");
    expect(segments).toEqual(["hello", "world"]);
  });
});

describe("isCjk / isLatin", () => {
  it("identifies CJK characters", () => {
    expect(isCjk("中")).toBe(true);
    expect(isCjk("a")).toBe(false);
  });
  it("identifies Latin characters", () => {
    expect(isLatin("a")).toBe(true);
    expect(isLatin("Z")).toBe(true);
    expect(isLatin("中")).toBe(false);
  });
});
```

- [ ] **Step 2: Write index build and search tests**

```typescript
// tests/search.test.ts — append

import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIndex, isIndexStale, search } from "../src/search.js";

describe("buildIndex and search", () => {
  it("builds index from wiki files and searches", async () => {
    const root = await mkdtemp(join(tmpdir(), "search-test-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/rag.md"), `---
type: concept
title: "RAG"
---
# RAG

Retrieval Augmented Generation is a technique.
`, "utf8");
    await writeFile(join(root, "wiki/general/concepts/transformer.md"), `---
type: concept
title: "Transformer"
---
# Transformer

Transformer architecture uses attention mechanism.
`, "utf8");

    const index = await buildIndex(root);
    expect(index.totalDocs).toBe(2);
    expect(index.postings["rag"]).toBeDefined();
    expect(index.postings["retrieval"]).toBeDefined();

    // Search
    const results = await search(root, "RAG retrieval");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].path).toContain("rag");
  });

  it("handles Chinese query", async () => {
    const root = await mkdtemp(join(tmpdir(), "search-test-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/llm.md"), `---
type: concept
title: "语言模型"
---
# 语言模型

大规模语言模型基于 Transformer 架构。
`, "utf8");

    const results = await search(root, "语言模型");
    expect(results.length).toBeGreaterThan(0);
    // Unigram "语" + "言" + bigram "语言" should all match
    expect(results[0].path).toContain("llm");
  });

  it("detects stale index after file changes", async () => {
    const root = await mkdtemp(join(tmpdir(), "search-test-"));
    await mkdir(join(root, "wiki/general"), { recursive: true });
    await writeFile(join(root, "wiki/general/a.md"), "# A", "utf8");

    const index = await buildIndex(root);
    expect(await isIndexStale(root, index)).toBe(false);

    // Add a new file
    await writeFile(join(root, "wiki/general/b.md"), "# B", "utf8");
    expect(await isIndexStale(root, index)).toBe(true);
  });

  it("returns empty results when no match", async () => {
    const root = await mkdtemp(join(tmpdir(), "search-test-"));
    await mkdir(join(root, "wiki/general"), { recursive: true });
    await writeFile(join(root, "wiki/general/a.md"), "# Hello world", "utf8");

    const results = await search(root, "zzzznotfound");
    expect(results).toHaveLength(0);
  });
});
```

- [ ] **Step 3: Run tests**

```bash
npx vitest run tests/search.test.ts 2>&1 | tail -20
```

Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add tests/search.test.ts
git -c commit.gpgsign=false commit -m "test: add search engine tests"
```

---

### Task 6: Update query tests + full regression

**Files:**
- Modify: `tests/query.test.ts`, `tests/cli.test.ts`

- [ ] **Step 1: Run full test suite**

```bash
npx vitest run 2>&1
```

Expected: some tests may fail due to changed behavior.

- [ ] **Step 2: Fix failing tests**

Common issues:
- Query results now use TF-IDF scoring instead of substring occurrence count
- Snippet text may differ (first best-match line vs substring match line)
- Query test for "nohup" should still work since it's a substring within body text
- Remove tests related to agent synthesis

- [ ] **Step 3: Run full test suite again**

```bash
npx vitest run 2>&1
```

Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add tests/ tests/query.test.ts tests/cli.test.ts
git -c commit.gpgsign=false commit -m "test: update query tests for search engine"
```
