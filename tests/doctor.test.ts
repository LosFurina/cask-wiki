import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { doctorVault, formatDoctorReport } from "../src/doctor.js";

const execFileAsync = promisify(execFile);

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe("doctorVault", () => {
  it("reports vault environment checks", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-doctor-"));
    await execFileAsync("git", ["init"], { cwd: root });
    await mkdir(join(root, ".llm-wiki"), { recursive: true });
    await mkdir(join(root, "raw/general/articles"), { recursive: true });
    await mkdir(join(root, "wiki/general/concepts"), { recursive: true });
    await writeFile(join(root, ".llm-wiki/config.json"), JSON.stringify({
      agent: { command: "node" },
      publish: { out: "public-content" }
    }), "utf8");
    await mkdir(join(root, "public-content"), { recursive: true });

    const report = await doctorVault(root);

    expect(report.ok).toBe(true);
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "git.repository",
      status: "ok"
    }));
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "config.valid",
      status: "ok"
    }));
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "agent.command",
      status: "ok"
    }));
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "publish.out",
      status: "ok"
    }));
    expect(await exists(join(root, "public-content/.llm-wiki-write-test"))).toBe(false);
  });

  it("reports invalid config and missing vault structure", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-doctor-"));
    await mkdir(join(root, ".llm-wiki"), { recursive: true });
    await writeFile(join(root, ".llm-wiki/config.json"), "{ invalid", "utf8");

    const report = await doctorVault(root);

    expect(report.ok).toBe(false);
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "git.repository",
      status: "error"
    }));
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "config.valid",
      status: "error"
    }));
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "vault.structure",
      status: "error"
    }));
  });

  it("formats a readable markdown report", async () => {
    const root = await mkdtemp(join(tmpdir(), "llm-wiki-doctor-"));
    const report = await doctorVault(root);

    const markdown = formatDoctorReport(report);

    expect(markdown).toContain("# Wiki Doctor Report");
    expect(markdown).toContain("git.repository");
    expect(markdown).toContain("Summary");
  });
});
