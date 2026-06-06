import { readFile, readdir, stat, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import matter from "gray-matter";

export function isCjk(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x4e00 && code <= 0x9fff)
      || (code >= 0x3040 && code <= 0x309f)
      || (code >= 0x30a0 && code <= 0x30ff)
      || (code >= 0x3400 && code <= 0x4dbf);
}

export function isLatin(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x41 && code <= 0x5a)
      || (code >= 0x61 && code <= 0x7a)
      || (code >= 0xc0 && code <= 0x24f);
}

export function isDigit(char: string): boolean {
  const code = char.charCodeAt(0);
  return code >= 0x30 && code <= 0x39;
}

type CharType = "cjk" | "latin" | "digit" | "other";

function charType(char: string): CharType {
  if (isCjk(char)) return "cjk";
  if (isLatin(char)) return "latin";
  if (isDigit(char)) return "digit";
  return "other";
}

export function segmentText(text: string): string[] {
  const segments: string[] = [];
  let current = "";
  let currentType: CharType | null = null;
  for (const char of text) {
    const type = charType(char);
    if (type === "other") {
      if (current) { segments.push(current); current = ""; }
      currentType = null;
      continue;
    }
    if (currentType !== null && type !== currentType) {
      segments.push(current);
      current = "";
    }
    current += char;
    currentType = type;
  }
  if (current) segments.push(current);
  return segments;
}

export function tokenizeCjk(text: string): string[] {
  const tokens: string[] = [];
  for (let i = 0; i < text.length; i++) tokens.push(text[i]);
  for (let i = 0; i < text.length - 1; i++) tokens.push(text.slice(i, i + 2));
  return tokens;
}

export function tokenizeLatin(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(Boolean);
}

export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const segments = segmentText(text);
  for (const segment of segments) {
    if (segment.length === 0) continue;
    const type = charType(segment[0]);
    if (type === "cjk") tokens.push(...tokenizeCjk(segment));
    else if (type === "latin") tokens.push(...tokenizeLatin(segment));
    else if (type === "digit") tokens.push(segment);
  }
  return tokens;
}


export interface Posting {
  tf: number;
}

export interface DocInfo {
  path: string;
  title: string;
  length: number;
}

export interface SearchIndex {
  version: number;
  totalDocs: number;
  builtAt: number;
  postings: Record<string, Record<string, Posting>>;
  docStore: Record<string, DocInfo>;
  fileStats: Record<string, { mtime: number; size: number }>;
}

const MANAGEMENT_PAGES = new Set([
  "wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md",
]);

function docId(path: string): string {
  return "doc:" + path;
}

async function findWikiFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(join(root, dir), { withFileTypes: true });
    } catch { return; }
    for (const entry of entries) {
      const relPath = dir ? dir + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        await walk(relPath);
      } else if (entry.isFile() && entry.name.endsWith(".md") && !MANAGEMENT_PAGES.has(relPath)) {
        files.push(relPath);
      }
    }
  }
  await walk("wiki");
  return files.sort();
}

export async function buildIndex(root: string): Promise<SearchIndex> {
  const files = await findWikiFiles(root);
  const fileStats: SearchIndex["fileStats"] = {};
  for (const file of files) {
    try {
      const s = await stat(join(root, file));
      fileStats[file] = { mtime: s.mtimeMs, size: s.size };
    } catch { /* skip */ }
  }

  const postings: SearchIndex["postings"] = {};
  const docStore: SearchIndex["docStore"] = {};

  for (const file of files) {
    const content = await readFile(join(root, file), "utf8");
    const parsed = matter(content);
    const body = parsed.content;
    const title = typeof parsed.data?.title === "string" ? parsed.data.title : file;
    const tokens = tokenize(body);
    const id = docId(file);

    const termFreq = new Map<string, number>();
    for (const token of tokens) {
      termFreq.set(token, (termFreq.get(token) ?? 0) + 1);
    }
    for (const [term, tf] of termFreq) {
      if (!postings[term]) postings[term] = {};
      postings[term][id] = { tf };
    }
    docStore[id] = { path: file, title, length: tokens.length };
  }

  return {
    version: 1,
    totalDocs: files.length,
    builtAt: Date.now(),
    postings,
    docStore,
    fileStats,
  };
}

const INDEX_CACHE_PATH = ".llm-wiki/search-index.json";

export async function saveIndex(root: string, index: SearchIndex): Promise<void> {
  const cacheDir = join(root, ".llm-wiki");
  await mkdir(cacheDir, { recursive: true });
  await writeFile(join(root, INDEX_CACHE_PATH), JSON.stringify(index), "utf8");
}

export async function loadIndex(root: string): Promise<SearchIndex | null> {
  try {
    const content = await readFile(join(root, INDEX_CACHE_PATH), "utf8");
    return JSON.parse(content) as SearchIndex;
  } catch {
    return null;
  }
}

export async function isIndexStale(root: string, index: SearchIndex): Promise<boolean> {
  const files = await findWikiFiles(root);
  const indexedFiles = new Set(Object.keys(index.fileStats));
  if (files.length !== indexedFiles.size) return true;
  for (const f of files) {
    if (!indexedFiles.has(f)) return true;
    const cached = index.fileStats[f];
    try {
      const s = await stat(join(root, f));
      if (s.mtimeMs !== cached.mtime || s.size !== cached.size) return true;
    } catch { return true; }
  }
  return false;
}

export interface SearchResult {
  path: string;
  title: string;
  snippet: string;
  score: number;
}

function tfIdfScore(
  queryTerms: string[],
  docId: string,
  docInfo: DocInfo,
  postings: SearchIndex["postings"],
  totalDocs: number
): number {
  let total = 0;
  for (const term of queryTerms) {
    const termPostings = postings[term];
    if (!termPostings) continue;
    const posting = termPostings[docId];
    if (!posting) continue;
    const tf = posting.tf / docInfo.length;
    const docsWithTerm = Object.keys(termPostings).length;
    const idf = Math.log((totalDocs + 1) / (docsWithTerm + 1)) + 1;
    total += tf * idf;
  }
  return total;
}

export async function search(root: string, queryText: string): Promise<SearchResult[]> {
  const queryTerms = [...new Set(tokenize(queryText))];
  if (queryTerms.length === 0) return [];

  let index = await loadIndex(root);
  if (!index || (await isIndexStale(root, index))) {
    index = await buildIndex(root);
    await saveIndex(root, index);
  }

  const scores = new Map<string, number>();
  for (const docId of Object.keys(index.docStore)) {
    const docInfo = index.docStore[docId];
    const score = tfIdfScore(queryTerms, docId, docInfo, index.postings, index.totalDocs);
    if (score > 0) scores.set(docId, score);
  }

  const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);

  const results: SearchResult[] = [];
  for (const [docId, score] of sorted) {
    const docInfo = index.docStore[docId];
    let content: string;
    try {
      content = await readFile(join(root, docInfo.path), "utf8");
    } catch { continue; }
    const body = content.replace(/^---[\s\S]*?\n---\n?/, "");
    const lines = body.split("\n");
    let bestLine = lines[0] ?? "";
    let bestCount = 0;
    for (const line of lines) {
      const lower = line.toLowerCase();
      const count = queryTerms.filter((t) => lower.includes(t)).length;
      if (count > bestCount) { bestCount = count; bestLine = line.trim(); }
    }
    results.push({ path: docInfo.path, title: docInfo.title, snippet: bestLine.slice(0, 200), score });
  }

  return results;
}
