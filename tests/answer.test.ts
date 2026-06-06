import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerWiki } from "../src/answer.js";

describe("answerWiki", () => {
  it("builds a local extractive answer with wiki and raw citations", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-answer-"));
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "raw/general/articles/rag.md"), "# Raw", "utf8");
    await writeFile(join(root, "wiki/general/concepts/rag.md"), `---
type: concept
domain: [general]
title: "RAG"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/rag.md
source_count: 1
related: []
tags: [retrieval]
status: active
confidence: medium
published: true
visibility: public
---
# RAG

Retrieval augmented generation grounds model answers in retrieved source material.
`, "utf8");

    const answer = await answerWiki(root, "retrieval source");

    expect(answer.answer).toContain("Retrieval augmented generation");
    expect(answer.citations).toContainEqual({
      wikiPath: "wiki/general/concepts/rag.md",
      sources: ["raw/general/articles/rag.md"]
    });
    expect(answer.matches[0].path).toBe("wiki/general/concepts/rag.md");
  });
});

