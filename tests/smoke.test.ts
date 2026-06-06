import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

describe("project setup", () => {
  it("runs tests", () => {
    expect(true).toBe(true);
  });

  it("shows help with --help flag", async () => {
    const result = await runCli(["--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage: llm-wiki <command> [options]");
    expect(result.stdout).toContain("init");
    expect(result.stdout).toContain("ingest");
    expect(result.stdout).toContain("lint");
    expect(result.stdout).toContain("query");
    expect(result.stdout).toContain("publish");
    expect(result.stdout).toContain("--domains");
  });

  it("shows help with no arguments", async () => {
    const result = await runCli([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("init");
  });

  it("shows help with -h flag", async () => {
    const result = await runCli(["-h"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage:");
  });
});
