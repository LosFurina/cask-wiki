import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface IngestRunRecord {
  kind: "ingest";
  startedAt: string;
  rawTargets: string[];
  deletedTargets?: string[];
  mode: "dry-run" | "executed";
  lint?: {
    warnings: number;
    errors: number;
  };
  committed?: boolean;
}

export interface SaveIngestRunInput {
  root: string;
  record: Omit<IngestRunRecord, "kind" | "startedAt">;
  prompt: string;
  stdout?: string;
  stderr?: string;
  now?: Date;
}

function timestampForPath(date: Date): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

export async function saveIngestRun(input: SaveIngestRunInput): Promise<string> {
  const startedAt = (input.now ?? new Date()).toISOString();
  const runDir = join(input.root, ".llm-wiki", "runs", timestampForPath(new Date(startedAt)));
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, "run.json"), `${JSON.stringify({
    kind: "ingest",
    startedAt,
    ...input.record
  }, null, 2)}\n`, "utf8");
  await writeFile(join(runDir, "prompt.md"), input.prompt, "utf8");
  await writeFile(join(runDir, "stdout.txt"), input.stdout ?? "", "utf8");
  await writeFile(join(runDir, "stderr.txt"), input.stderr ?? "", "utf8");
  return runDir;
}

