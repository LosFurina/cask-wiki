import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export type IngestStatus = "pending" | "done" | "failed";

export interface IngestStateItem {
  status: IngestStatus;
  updatedAt: number;
  runId?: string;
  error?: string;
}

export interface IngestState {
  version: number;
  items: Record<string, IngestStateItem>;
}

const STATE_PATH = ".cask/ingest-state.json";

export async function readIngestState(root: string): Promise<IngestState> {
  try {
    const content = await readFile(join(root, STATE_PATH), "utf8");
    const parsed = JSON.parse(content) as IngestState;
    if (!parsed.items) return { version: 1, items: {} };
    return parsed;
  } catch {
    return { version: 1, items: {} };
  }
}

export async function writeIngestState(root: string, state: IngestState): Promise<void> {
  await mkdir(join(root, ".cask"), { recursive: true });
  await writeFile(join(root, STATE_PATH), JSON.stringify(state, null, 2), "utf8");
}

export async function setIngestStatus(
  root: string,
  rawPath: string,
  status: IngestStatus,
  opts: { runId?: string; error?: string } = {}
): Promise<IngestState> {
  const state = await readIngestState(root);
  state.items[rawPath] = {
    status,
    updatedAt: Date.now(),
    ...(opts.runId !== undefined ? { runId: opts.runId } : {}),
    ...(opts.error !== undefined ? { error: opts.error } : {}),
  };
  await writeIngestState(root, state);
  return state;
}

export async function getFailedTargets(root: string): Promise<string[]> {
  const state = await readIngestState(root);
  return Object.entries(state.items)
    .filter(([, item]) => item.status !== "done")
    .map(([path]) => path)
    .sort();
}
