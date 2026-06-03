import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

export interface QueryMatch {
  path: string;
  title: string;
  snippet: string;
  score: number;
}

async function markdownFiles(root: string, directory = "wiki"): Promise<string[]> {
  const absoluteDirectory = join(root, directory);
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return markdownFiles(root, path);
    }
    return entry.isFile() && entry.name.endsWith(".md") ? [path] : [];
  }));
  return files.flat().sort();
}

function titleFromMarkdown(content: string, fallback: string): string {
  const frontmatterTitle = content.match(/^---\n[\s\S]*?\ntitle:\s*"?([^"\n]+)"?[\s\S]*?\n---/m)?.[1];
  if (frontmatterTitle) {
    return frontmatterTitle;
  }
  return content.match(/^#\s+(.+)$/m)?.[1] ?? fallback;
}

function snippetFor(content: string, query: string): string {
  const body = content.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const normalizedQuery = query.toLowerCase();
  const line = body
    .split("\n")
    .find((candidate) => candidate.toLowerCase().includes(normalizedQuery));
  return (line ?? body.split("\n").find(Boolean) ?? "").trim();
}

export async function queryWiki(root: string, query: string): Promise<QueryMatch[]> {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return [];
  }

  const files = await markdownFiles(root);
  const matches = await Promise.all(files.map(async (path) => {
    const absolutePath = join(root, path);
    const content = await readFile(absolutePath, "utf8");
    const normalizedContent = content.toLowerCase();
    const occurrences = normalizedContent.split(normalizedQuery).length - 1;
    if (occurrences === 0) {
      return undefined;
    }
    return {
      path: relative(root, absolutePath),
      title: titleFromMarkdown(content, path),
      snippet: snippetFor(content, query),
      score: occurrences
    };
  }));

  return matches
    .filter((match): match is QueryMatch => Boolean(match))
    .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path));
}
