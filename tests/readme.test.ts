import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("README", () => {
  it("documents the default local-first workflow", async () => {
    const readme = await readFile("README.md", "utf8");

    expect(readme).toContain("llm-wiki init");
    expect(readme).toContain("llm-wiki ingest");
    expect(readme).toContain("llm-wiki lint");
    expect(readme).toContain("llm-wiki publish");
    expect(readme).toContain("raw/");
    expect(readme).toContain("wiki/");
    expect(readme).toContain("git");
    expect(readme).toContain("publish.out");
    expect(readme).toContain("Astro");
    expect(readme).toContain("raw/ai/articles");
    expect(readme).toContain("wiki/ai/");
    expect(readme).toContain("llm-wiki init ./my-wiki");
    expect(readme).toContain("Codex, Claude, Cursor, Gemini CLI");
    expect(readme).toContain("AGENT-writing.md");
    expect(readme).toContain("\"command\": \"codex\"");
    expect(readme).toContain("\"command\": \"claude\"");
    expect(readme).toContain("If agent.command is set");
    expect(readme).toContain("If agent.command is not set");
  });
});
