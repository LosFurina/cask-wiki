import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { ensureGitRepository, commitVaultManagedChanges } from "../src/git.js";

describe("cask diff", () => {
  it("shows commit history for a wiki page", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-diff-"));
    await ensureGitRepository(root);
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), "---\ntype: concept\ndomain: [general]\ntitle: tmux\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# tmux\nv1\n", "utf8");
    await commitVaultManagedChanges(root, "first");
    await writeFile(join(root, "wiki/general/concepts/tmux.md"), "---\ntype: concept\ndomain: [general]\ntitle: tmux\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# tmux\nv2\n", "utf8");
    await commitVaultManagedChanges(root, "second");

    const result = await runCli(["diff", "wiki/general/concepts/tmux.md"], { cwd: root });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("first");
    expect(result.stdout).toContain("second");
  });

  it("outputs JSON with --json", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-diff-json-"));
    await ensureGitRepository(root);
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, "wiki/general/concepts/x.md"), "---\ntype: concept\ndomain: [general]\ntitle: x\ncreated: 2026-06-22\nupdated: 2026-06-22\nsources: []\nsource_count: 0\nrelated: []\ntags: []\nstatus: active\nconfidence: medium\npublished: false\nvisibility: private\n---\n# x\n", "utf8");
    await commitVaultManagedChanges(root, "only");
    const result = await runCli(["diff", "wiki/general/concepts/x.md", "--json"], { cwd: root });
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.commits.length).toBe(1);
    expect(parsed.commits[0].subject).toBe("only");
    expect(typeof parsed.commits[0].hash).toBe("string");
  });

  it("exits 1 when page not found in history", async () => {
    const root = await mkdtemp(join(tmpdir(), "cask-diff-miss-"));
    await ensureGitRepository(root);
    const result = await runCli(["diff", "wiki/general/concepts/missing.md"], { cwd: root });
    expect(result.exitCode).toBe(1);
  });
});
