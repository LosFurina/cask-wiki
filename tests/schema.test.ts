import { describe, expect, it } from "vitest";
import { validateWikiPage } from "../src/schema.js";

const validPage = `---
type: concept
domain: [general]
title: "RAG"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/rag.md
source_count: 1
related:
  - wiki/general/concepts/llm-wiki.md
tags: [retrieval]
status: active
confidence: medium
published: true
visibility: public
---

# RAG
`;

describe("validateWikiPage", () => {
  it("accepts a valid wiki page", () => {
    const result = validateWikiPage(validPage, "wiki/general/concepts/rag.md");

    expect(result.diagnostics).toEqual([]);
    expect(result.page?.title).toBe("RAG");
  });

  it("reports missing required frontmatter fields", () => {
    const result = validateWikiPage(`---
title: "Broken"
---
`, "wiki/general/concepts/broken.md");

    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("schema.invalid");
  });

  it("reports invalid enum values", () => {
    const result = validateWikiPage(validPage.replace("status: active", "status: archived"), "wiki/general/concepts/rag.md");

    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("schema.invalid");
  });

  it("reports source_count mismatches", () => {
    const result = validateWikiPage(validPage.replace("source_count: 1", "source_count: 2"), "wiki/general/concepts/rag.md");

    expect(result.diagnostics).toContainEqual({
      severity: "error",
      code: "schema.source_count_mismatch",
      message: "source_count must equal sources.length",
      path: "wiki/general/concepts/rag.md"
    });
  });
});
