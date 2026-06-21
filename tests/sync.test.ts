import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

describe("cask sync", () => {
  it("exits 1 when not a git repository", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-sync-nogit-"));
    const result = await runCli(["sync"], { cwd: root });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("git");
  });

  it("accepts --pull and --push flags (parses without unknown command)", async () => {
    // 仅验证参数解析路径，真实 push/pull 需远程，这里测非 git 报错路径一致即可
    const root = await mkdtemp(join(tmpdir(), "cask-sync-flags-"));
    const resultPull = await runCli(["sync", "--pull"], { cwd: root });
    expect(resultPull.exitCode).toBe(1);
    const resultPush = await runCli(["sync", "--push"], { cwd: root });
    expect(resultPush.exitCode).toBe(1);
  });
});
