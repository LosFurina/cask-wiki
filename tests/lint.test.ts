import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lintVault } from "../src/lint.js";

async function makeVault(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "llm-wiki-lint-"));
  await mkdir(join(root, "raw/general/articles"), { recursive: true });
  await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
  return root;
}

function conceptPage(overrides: Partial<{ title: string; body: string }> = {}): string {
  const title = overrides.title ?? "RAG";
  const body = overrides.body ?? "See [[wiki/general/concepts/missing-link.md]].";

  return `---
type: concept
domain: [general]
title: "${title}"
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

# ${title}

${body}
`;
}

describe("lintVault", () => {
  it("reports missing source files", async () => {
    const root = await makeVault();
    await writeFile(join(root, "wiki/general/concepts/rag.md"), conceptPage(), "utf8");

    const diagnostics = await lintVault(root);

    expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain("source.missing");
  });

  it("reports missing related wiki files as warnings", async () => {
    const root = await makeVault();
    await writeFile(join(root, "raw/general/articles/rag.md"), "# Raw", "utf8");
    await writeFile(join(root, "wiki/general/concepts/rag.md"), conceptPage(), "utf8");

    const diagnostics = await lintVault(root);

    expect(diagnostics).toContainEqual({
      severity: "warning",
      code: "related.missing",
      message: "related path does not exist: wiki/general/concepts/llm-wiki.md",
      path: "wiki/general/concepts/rag.md"
    });
  });

  it("reports broken wikilinks as warnings", async () => {
    const root = await makeVault();
    await writeFile(join(root, "raw/general/articles/rag.md"), "# Raw", "utf8");
    await writeFile(join(root, "wiki/general/concepts/llm-wiki.md"), conceptPage({ title: "LLM Wiki", body: "" }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/rag.md"), conceptPage(), "utf8");

    const diagnostics = await lintVault(root);

    expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain("wikilink.missing");
  });

  it("reports raw files that are not referenced by any source", async () => {
    const root = await makeVault();
    await writeFile(join(root, "raw/general/articles/unprocessed.md"), "# Raw", "utf8");

    const diagnostics = await lintVault(root);

    expect(diagnostics).toContainEqual({
      severity: "warning",
      code: "raw.uningested",
      message: "raw file is not referenced by any wiki page: raw/general/articles/unprocessed.md",
      path: "raw/general/articles/unprocessed.md"
    });
  });

  it("reports raw domains that do not have matching wiki domain directories", async () => {
    const root = await makeVault();
    await mkdir(join(root, "raw/ai/articles"), { recursive: true });
    await writeFile(join(root, "raw/ai/articles/model.md"), "# Raw", "utf8");

    const diagnostics = await lintVault(root);

    expect(diagnostics).toContainEqual({
      severity: "warning",
      code: "domain.wiki_missing",
      message: "raw domain has no matching wiki domain directory: ai",
      path: "raw/ai"
    });
  });

  it("does not treat a markdown file directly under raw as a domain", async () => {
    const root = await makeVault();
    await writeFile(join(root, "raw/Run-in-background.md"), "# Raw", "utf8");

    const diagnostics = await lintVault(root);

    expect(diagnostics).not.toContainEqual({
      severity: "warning",
      code: "domain.wiki_missing",
      message: "raw domain has no matching wiki domain directory: Run-in-background.md",
      path: "raw/Run-in-background.md"
    });
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain("raw.uningested");
  });

  it("changed lint ignores unrelated wiki pages outside the changed set", async () => {
    const root = await makeVault();
    await writeFile(join(root, "wiki/general/concepts/broken.md"), `---
title: "Broken"
---
`, "utf8");
    await writeFile(join(root, "raw/general/articles/new.md"), "# Raw", "utf8");

    const diagnostics = await lintVault(root, {
      mode: "changed",
      changedFiles: ["raw/general/articles/new.md"]
    });

    expect(diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("schema.invalid");
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toContain("raw.uningested");
  });
});
