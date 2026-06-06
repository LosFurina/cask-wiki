import { describe, expect, it } from "vitest";
import { tokenize, tokenizeCjk, tokenizeLatin, segmentText, isCjk, isLatin } from "../src/search.js";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIndex, isIndexStale, search } from "../src/search.js";

describe("tokenize", () => {
  it("tokenizes pure Chinese text - unigrams and bigrams", () => {
    const tokens = tokenize("机器学习");
    expect(tokens).toContain("机");
    expect(tokens).toContain("器");
    expect(tokens).toContain("学");
    expect(tokens).toContain("习");
    expect(tokens).toContain("机器");
    expect(tokens).toContain("器学");
    expect(tokens).toContain("学习");
  });

  it("tokenizes pure English text - lowercase words", () => {
    const tokens = tokenize("Transformer architecture");
    expect(tokens).toContain("transformer");
    expect(tokens).toContain("architecture");
    expect(tokens).not.toContain("Transformer");
  });

  it("tokenizes mixed Chinese-English text", () => {
    const tokens = tokenize("Transformer架构详解");
    expect(tokens).toContain("transformer");
    expect(tokens).toContain("架");
    expect(tokens).toContain("架构");
    expect(tokens).toContain("详解");
  });

  it("handles digits", () => {
    const tokens = tokenize("GPT-4模型");
    expect(tokens).toContain("gpt");
    expect(tokens).toContain("4");
    expect(tokens).toContain("模");
    expect(tokens).toContain("型");
  });

  it("returns empty for empty input", () => {
    expect(tokenize("")).toEqual([]);
  });

  it("handles single CJK character (no bigram)", () => {
    const tokens = tokenize("中");
    expect(tokens).toEqual(["中"]);
  });

  it("handles punctuation as delimiter", () => {
    const tokens = tokenize("hello.world");
    expect(tokens).toContain("hello");
    expect(tokens).toContain("world");
    expect(tokens).not.toContain("hello.world");
  });
});

describe("segmentText", () => {
  it("splits Chinese and English segments", () => {
    expect(segmentText("Hello世界")).toEqual(["Hello", "世界"]);
  });

  it("treats punctuation as delimiters", () => {
    expect(segmentText("hello.world")).toEqual(["hello", "world"]);
  });

  it("handles consecutive type changes", () => {
    expect(segmentText("a1中")).toEqual(["a", "1", "中"]);
  });
});

describe("isCjk / isLatin", () => {
  it("identifies CJK characters", () => {
    expect(isCjk("中")).toBe(true);
    expect(isCjk("a")).toBe(false);
    expect(isCjk("1")).toBe(false);
  });

  it("identifies Latin characters", () => {
    expect(isLatin("a")).toBe(true);
    expect(isLatin("Z")).toBe(true);
    expect(isLatin("中")).toBe(false);
    expect(isLatin("1")).toBe(false);
  });
});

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
    expect(results[0].path).toContain("llm");
  });

  it("detects stale index after file changes", async () => {
    const root = await mkdtemp(join(tmpdir(), "search-test-"));
    await mkdir(join(root, "wiki/general"), { recursive: true });
    await writeFile(join(root, "wiki/general/a.md"), "# A", "utf8");

    const index = await buildIndex(root);
    expect(await isIndexStale(root, index)).toBe(false);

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

  it("ranks results by relevance", async () => {
    const root = await mkdtemp(join(tmpdir(), "search-test-"));
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    // Document with "background" in title and body
    await writeFile(join(root, "wiki/general/concepts/background.md"), `---
title: "Background jobs"
---
# Background jobs

Run commands in the background with nohup.
`, "utf8");
    // Document with "background" only once
    await writeFile(join(root, "wiki/general/concepts/other.md"), `---
title: "Other"
---
# Other

This has a background reference.
`, "utf8");

    const results = await search(root, "background");
    expect(results.length).toBe(2);
    expect(results[0].path).toContain("background");
    expect(results[0].score).toBeGreaterThan(results[1].score);
  });

  it("excludes management pages from index", async () => {
    const root = await mkdtemp(join(tmpdir(), "search-test-"));
    await mkdir(join(root, "wiki"), { recursive: true });
    await writeFile(join(root, "wiki/index.md"), "# Index", "utf8");
    await writeFile(join(root, "wiki/log.md"), "# Log", "utf8");
    await writeFile(join(root, "wiki/hot.md"), "# Hot", "utf8");
    await mkdir(join(root, "wiki/maps"), { recursive: true });
    await writeFile(join(root, "wiki/maps/dashboard.md"), "# Dashboard", "utf8");
    // One real page
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/test.md"), "# Test page", "utf8");

    const index = await buildIndex(root);
    expect(index.totalDocs).toBe(1); // only test.md
  });
});
