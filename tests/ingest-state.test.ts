import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readIngestState, setIngestStatus, getFailedTargets, writeIngestState } from "../src/ingest-state.js";

describe("ingest-state", () => {
  it("returns empty state when file missing", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-empty-"));
    const state = await readIngestState(root);
    expect(state.version).toBe(1);
    expect(state.items).toEqual({});
  });

  it("setIngestStatus persists and returns updated state", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-set-"));
    await setIngestStatus(root, "raw/a.md", "pending");
    await setIngestStatus(root, "raw/a.md", "done", { runId: "r1" });
    const state = await readIngestState(root);
    expect(state.items["raw/a.md"].status).toBe("done");
    expect(state.items["raw/a.md"].runId).toBe("r1");
  });

  it("getFailedTargets returns pending and failed, not done", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-failed-"));
    await setIngestStatus(root, "raw/done.md", "done");
    await setIngestStatus(root, "raw/pending.md", "pending");
    await setIngestStatus(root, "raw/failed.md", "failed", { error: "exit 1" });
    const failed = await getFailedTargets(root);
    expect(failed.sort()).toEqual(["raw/failed.md", "raw/pending.md"]);
  });

  it("preserves error field on failed", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-err-"));
    await setIngestStatus(root, "raw/x.md", "failed", { error: "boom" });
    const state = await readIngestState(root);
    expect(state.items["raw/x.md"].error).toBe("boom");
  });

  it("writeIngestState then readIngestState round-trips", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-rt-"));
    await writeIngestState(root, { version: 1, items: { "raw/y.md": { status: "pending", updatedAt: 123 } } });
    const state = await readIngestState(root);
    expect(state.items["raw/y.md"].updatedAt).toBe(123);
  });

  it("throws on corrupt state file instead of silently resetting", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-corrupt-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await writeFile(join(root, ".cask/ingest-state.json"), "{ not valid json", "utf8");
    await expect(readIngestState(root)).rejects.toThrow(/Corrupt ingest state/);
  });

  it("throws on malformed state shape", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-state-malformed-"));
    await mkdir(join(root, ".cask"), { recursive: true });
    await writeFile(join(root, ".cask/ingest-state.json"), JSON.stringify({ version: "1", items: {} }), "utf8");
    await expect(readIngestState(root)).rejects.toThrow(/Malformed ingest state/);
  });
});
