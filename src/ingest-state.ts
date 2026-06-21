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
  let content: string;
  try {
    content = await readFile(join(root, STATE_PATH), "utf8");
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { version: 1, items: {} };
    throw new Error(`Failed to read ingest state (${STATE_PATH}): ${err instanceof Error ? err.message : String(err)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err: unknown) {
    throw new Error(`Corrupt ingest state (${STATE_PATH}): ${err instanceof Error ? err.message : String(err)}`);
  }
  if (
    typeof parsed !== "object" || parsed === null ||
    typeof (parsed as any).version !== "number" ||
    typeof (parsed as any).items !== "object" || (parsed as any).items === null
  ) {
    throw new Error(`Malformed ingest state (${STATE_PATH}): expected { version: number, items: object }`);
  }
  return parsed as IngestState;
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
