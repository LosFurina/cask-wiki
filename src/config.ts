import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface LlmWikiConfig {
  vault?: string;
  domain?: string;
  agent?: {
    command?: string;
  };
  publish?: {
    out?: string;
  };
}

export async function readConfig(root: string): Promise<LlmWikiConfig> {
  try {
    return JSON.parse(await readFile(join(root, ".llm-wiki/config.json"), "utf8")) as LlmWikiConfig;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}
