import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("README", () => {
  it("documents the default local-first workflow", async () => {
    const readme = await readFile("README.md", "utf8");

    expect(readme).toContain("cask init");
    expect(readme).toContain("cask ingest");
    expect(readme).toContain("cask lint");
    expect(readme).toContain("cask publish");
    expect(readme).toContain("cask query");
    expect(readme).toContain("cask doctor");
    expect(readme).toContain("raw/");
    expect(readme).toContain("wiki/");
    expect(readme).toContain("git");
    expect(readme).toContain("publish");
    expect(readme).toContain("\"out\"");
    expect(readme).toContain("Astro");
    expect(readme).toContain("cask init ./my-wiki");
    expect(readme).toContain("AGENT-writing.md");
    expect(readme).toContain("\"pi -p\"");
    expect(readme).toContain("claude");
    expect(readme).toContain("codex");
    expect(readme).toContain("MIT");
  });
});
