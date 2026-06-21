import type { SearchIndex } from "./search.js";

export interface FeedPage {
  slug: string;
  title: string;
  updated: string;
  visibility: "public" | "private";
  published: boolean;
  body: string;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function generateRssFeed(pages: FeedPage[]): string {
  const publicPages = pages
    .filter((p) => p.published && p.visibility === "public")
    .sort((a, b) => b.updated.localeCompare(a.updated))
    .slice(0, 20);
  const items = publicPages
    .map(
      (p) => `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>/wiki/${escapeXml(p.slug)}/</link>
      <guid>/wiki/${escapeXml(p.slug)}/</guid>
      <pubDate>${new Date(p.updated).toUTCString()}</pubDate>
    </item>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Wiki</title>
    <description>Published wiki pages</description>
${items}
  </channel>
</rss>
`;
}

export function generateSitemap(pages: FeedPage[], baseUrl: string): string {
  const urls = pages
    .filter((p) => p.published && p.visibility === "public")
    .map(
      (p) => `  <url>
    <loc>${escapeXml(baseUrl.replace(/\/$/, ""))}/wiki/${escapeXml(p.slug)}/</loc>
    <lastmod>${p.updated.slice(0, 10)}</lastmod>
  </url>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export function generateSiteSearchIndex(index: SearchIndex): {
  terms: Record<string, string[]>;
  docs: Record<string, { title: string; slug: string }>;
} {
  const terms: Record<string, string[]> = {};
  for (const [term, postings] of Object.entries(index.postings)) {
    terms[term] = Object.keys(postings)
      .map((id) => index.docStore[id]?.path)
      .filter((p): p is string => Boolean(p));
  }
  const docs: Record<string, { title: string; slug: string }> = {};
  for (const info of Object.values(index.docStore)) {
    docs[info.path] = {
      title: info.title,
      slug: info.path.split("/").pop()!.replace(/\.md$/, ""),
    };
  }
  return { terms, docs };
}
