import { search } from "./search.js";
import type { SearchResult } from "./search.js";

export type { SearchResult } from "./search.js";
export type QueryMatch = SearchResult;

export async function queryWiki(root: string, query: string): Promise<SearchResult[]> {
  return search(root, query);
}
