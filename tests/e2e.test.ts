import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

const publicConcept = `---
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

Source-backed summary.
`;

const privateConcept = `---
type: concept
domain: [general]
title: "Private Note"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/rag.md
source_count: 1
related: []
tags: [private]
status: active
confidence: medium
published: true
visibility: private
---

# Private Note
`;

describe("v1 closed loop", () => {
  it("initializes, lints, and publishes a public wiki page", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-e2e-vault-"));
    const out = await mkdtemp(join(tmpdir(), "llm-wiki-e2e-out-"));

    expect((await runCli(["init", root])).exitCode).toBe(0);
    await writeFile(join(root, "raw/general/articles/rag.md"), "# Raw RAG", "utf8");
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/rag.md"), publicConcept, "utf8");
    await writeFile(join(root, "wiki/general/concepts/private.md"), privateConcept, "utf8");

    const lint = await runCli(["lint", root]);
    expect(lint.exitCode).toBe(0);

    expect((await runCli(["publish", root, "--out", out])).exitCode).toBe(0);
    const exported = await readFile(join(out, "wiki/rag.md"), "utf8");
    const relations = JSON.parse(await readFile(join(out, "relations.json"), "utf8"));

    expect(exported).toContain("# RAG");
    expect(relations.pages.rag.sources).toEqual(["raw/general/articles/rag.md"]);
    await expect(readFile(join(out, "wiki/private.md"), "utf8")).rejects.toThrow();
  });
});
