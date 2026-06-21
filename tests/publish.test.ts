import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishVault } from "../src/publish.js";

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function makeVault(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "cask-publish-"));
  await mkdir(join(root, "raw/general/articles"), { recursive: true });
  await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
  await writeFile(join(root, "raw/general/articles/rag.md"), "# Raw", "utf8");
  return root;
}

function page(title: string, options: { published: boolean; visibility: "public" | "private"; related?: string[] }): string {
  const related = options.related ?? [];
  return `---
type: concept
domain: [general]
title: "${title}"
created: 2026-06-03
updated: 2026-06-03
sources:
  - raw/general/articles/rag.md
source_count: 1
related: [${related.map((item) => `"${item}"`).join(", ")}]
tags: [retrieval]
status: active
confidence: medium
published: ${options.published}
visibility: ${options.visibility}
---

# ${title}

See [[wiki/general/concepts/cask.md]].
`;
}

describe("publishVault", () => {
  it("exports only public published wiki pages", async () => {
    const root = await makeVault();
    const out = await mkdtemp(join(tmpdir(), "cask-astro-"));
    await writeFile(join(root, "wiki/general/concepts/rag.md"), page("RAG", {
      published: true,
      visibility: "public",
      related: ["wiki/general/concepts/cask.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/private.md"), page("Private", {
      published: true,
      visibility: "private"
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/draft.md"), page("Draft", {
      published: false,
      visibility: "public"
    }), "utf8");

    await publishVault(root, out);

    expect(await exists(join(out, "wiki/rag.md"))).toBe(true);
    expect(await exists(join(out, "wiki/private.md"))).toBe(false);
    expect(await exists(join(out, "wiki/draft.md"))).toBe(false);
  });

  it("rewrites Obsidian wikilinks to Astro routes", async () => {
    const root = await makeVault();
    const out = await mkdtemp(join(tmpdir(), "cask-astro-"));
    await writeFile(join(root, "wiki/general/concepts/rag.md"), page("RAG", {
      published: true,
      visibility: "public"
    }), "utf8");

    await publishVault(root, out);

    const exported = await readFile(join(out, "wiki/rag.md"), "utf8");
    expect(exported).toContain("[Cask](/wiki/cask/)");
  });

  it("generates static relation metadata", async () => {
    const root = await makeVault();
    const out = await mkdtemp(join(tmpdir(), "cask-astro-"));
    await writeFile(join(root, "wiki/general/concepts/rag.md"), page("RAG", {
      published: true,
      visibility: "public",
      related: ["wiki/general/concepts/cask.md"]
    }), "utf8");
    await writeFile(join(root, "wiki/general/concepts/cask.md"), page("LLM Wiki", {
      published: true,
      visibility: "public"
    }), "utf8");

    await publishVault(root, out);

    const relations = JSON.parse(await readFile(join(out, "relations.json"), "utf8"));
    expect(relations.pages.rag.related).toEqual(["cask"]);
    expect(relations.pages["cask"].backlinks).toEqual(["rag"]);
  });

  it("supports dry-run without writing export files", async () => {
    const root = await makeVault();
    const out = await mkdtemp(join(tmpdir(), "cask-astro-"));
    await writeFile(join(root, "wiki/general/concepts/rag.md"), page("RAG", {
      published: true,
      visibility: "public"
    }), "utf8");

    const result = await publishVault(root, out, { dryRun: true });

    expect(result.written).toContain("wiki/rag.md");
    expect(result.written).toContain("relations.json");
    expect(await exists(join(out, "wiki/rag.md"))).toBe(false);
    expect(await exists(join(out, "relations.json"))).toBe(false);
  });

  it("generates RSS, sitemap, and site search index", async () => {
    const root = await makeVault();
    const out = await mkdtemp(join(tmpdir(), "cask-astro-feed-"));
    await writeFile(join(root, "wiki/general/concepts/rag.md"), page("RAG", {
      published: true, visibility: "public"
    }), "utf8");
    await publishVault(root, out);
    expect(await exists(join(out, "feed.xml"))).toBe(true);
    expect(await exists(join(out, "sitemap.xml"))).toBe(true);
    expect(await exists(join(out, "search-index.json"))).toBe(true);
    const rss = await readFile(join(out, "feed.xml"), "utf8");
    expect(rss).toContain("<rss");
    expect(rss).toContain("RAG");
    const sitemap = await readFile(join(out, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("<urlset");
    const search = JSON.parse(await readFile(join(out, "search-index.json"), "utf8"));
    expect(search.docs).toBeDefined();
  });

  it("cleans stale exported wiki markdown files", async () => {
    const root = await makeVault();
    const out = await mkdtemp(join(tmpdir(), "cask-astro-"));
    await mkdir(join(out, "wiki"), { recursive: true });
    await writeFile(join(out, "wiki/stale.md"), "# Stale", "utf8");
    await writeFile(join(root, "wiki/general/concepts/rag.md"), page("RAG", {
      published: true,
      visibility: "public"
    }), "utf8");

    const result = await publishVault(root, out, { clean: true });

    expect(result.removed).toContain("wiki/stale.md");
    expect(await exists(join(out, "wiki/stale.md"))).toBe(false);
    expect(await exists(join(out, "wiki/rag.md"))).toBe(true);
  });
});
