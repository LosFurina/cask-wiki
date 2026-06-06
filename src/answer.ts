import { readFile } from "node:fs/promises";
import { join } from "node:path";
import matter from "gray-matter";
import { search, type SearchResult } from "./search.js";

export interface AnswerCitation {
  wikiPath: string;
  sources: string[];
}

export interface WikiAnswer {
  answer: string;
  citations: AnswerCitation[];
  matches: SearchResult[];
}

function firstUsefulLine(markdown: string, fallback: string): string {
  const body = markdown.replace(/^---[\s\S]*?\n---\n?/, "");
  const line = body
    .split("\n")
    .map((item) => item.trim())
    .find((item) => item.length > 0 && !item.startsWith("#"));
  return line ?? fallback;
}

export async function answerWiki(root: string, query: string): Promise<WikiAnswer> {
  const matches = await search(root, query);
  const citations: AnswerCitation[] = [];
  const answerLines: string[] = [];

  for (const match of matches.slice(0, 5)) {
    const markdown = await readFile(join(root, match.path), "utf8");
    const parsed = matter(markdown);
    const sources = Array.isArray(parsed.data.sources)
      ? parsed.data.sources.filter((source): source is string => typeof source === "string")
      : [];
    citations.push({
      wikiPath: match.path,
      sources
    });
    answerLines.push(`${firstUsefulLine(markdown, match.snippet)} [${match.path}]`);
  }

  return {
    answer: answerLines.length > 0
      ? answerLines.join("\n")
      : "No local wiki pages matched the query.",
    citations,
    matches
  };
}

