import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe("runCli", () => {
  it("runs init", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-cli-"));

    const result = await runCli(["init", root]);

    expect(result.exitCode).toBe(0);
    expect(await exists(join(root, "wiki/index.md"))).toBe(true);
  });
});
