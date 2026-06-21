import { describe, expect, it } from "vitest";
import { generateRssFeed, generateSitemap, generateSiteSearchIndex, type FeedPage } from "../src/feed.js";

const pages: FeedPage[] = [
  { slug: "tmux", title: "tmux", updated: "2026-06-22T10:00:00Z", visibility: "public", published: true, body: "body" },
  { slug: "private-page", title: "Private", updated: "2026-06-22T11:00:00Z", visibility: "private", published: true, body: "body" },
  { slug: "old", title: "Old", updated: "2026-06-01T00:00:00Z", visibility: "public", published: true, body: "body" },
];

describe("generateRssFeed", () => {
  it("produces valid RSS 2.0 XML with public pages sorted by updated desc, max 20", () => {
    const xml = generateRssFeed(pages);
    expect(xml).toContain("<rss");
    expect(xml).toContain("version=\"2.0\"");
    expect(xml).toContain("<title>tmux</title>");
    expect(xml).toContain("<title>Old</title>");
    expect(xml).not.toContain("<title>Private</title>"); // private excluded
    // tmux (06-22 10:00) before old (06-01)
    expect(xml.indexOf("tmux")).toBeLessThan(xml.indexOf("Old"));
  });

  it("limits RSS feed to 20 items", () => {
    const many: FeedPage[] = Array.from({ length: 25 }, (_, i) => ({
      slug: `page-${i}`,
      title: `Page ${i}`,
      updated: `2026-06-${String(i + 1).padStart(2, "0")}T00:00:00Z`,
      visibility: "public",
      published: true,
      body: "",
    }));
    const xml = generateRssFeed(many, "https://example.com");
    const itemCount = (xml.match(/<item>/g) || []).length;
    expect(itemCount).toBe(20);
  });

  it("escapes XML special chars in title", () => {
    const xml = generateRssFeed([{ slug: "x", title: "A & B <C>", updated: "2026-06-22T00:00:00Z", visibility: "public", published: true, body: "" }]);
    expect(xml).toContain("A &amp; B &lt;C&gt;");
  });
});

describe("generateSitemap", () => {
  it("produces sitemap XML with public page URLs", () => {
    const xml = generateSitemap(pages, "https://example.com");
    expect(xml).toContain("<urlset");
    expect(xml).toContain("https://example.com/wiki/tmux/");
    expect(xml).toContain("https://example.com/wiki/old/");
    expect(xml).not.toContain("private-page");
  });
});

describe("generateSiteSearchIndex", () => {
  it("produces slim index with terms and doc titles/slugs", () => {
    const index = {
      version: 1, totalDocs: 1, builtAt: 1,
      postings: { "tmux": { "doc:wiki/general/concepts/tmux.md": { tf: 1 } } },
      docStore: { "doc:wiki/general/concepts/tmux.md": { path: "wiki/general/concepts/tmux.md", title: "tmux", length: 5 } },
      fileStats: {},
    };
    const slim = generateSiteSearchIndex(index as any);
    expect(slim.terms["tmux"]).toContain("wiki/general/concepts/tmux.md");
    expect(slim.docs["wiki/general/concepts/tmux.md"].title).toBe("tmux");
  });
});
