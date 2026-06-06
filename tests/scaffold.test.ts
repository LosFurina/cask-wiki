import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scaffoldFiles } from "../src/scaffold.js";
import type { DomainDef } from "../src/domains.js";

describe("scaffoldFiles", () => {
  const domains: DomainDef[] = [
    { id: "tech", name: "技术学习", description: "编程、架构、工具链" },
    { id: "work", name: "工作", description: "项目管理、方案设计" },
  ];

  it("generates AGENT.md with domain table", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const content = await readFile(join(root, "AGENT.md"), "utf8");
    expect(content).toContain("tech");
    expect(content).toContain("work");
    expect(content).toContain("技术学习");
    expect(content).toContain("多域架构");
  });

  it("generates AGENT-schema.md with frontmatter spec", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const content = await readFile(join(root, "AGENT-schema.md"), "utf8");
    expect(content).toContain("Frontmatter 规范");
    expect(content).toContain("source_count");
    expect(content).toContain("entity");
  });

  it("generates AGENT-workflows.md with ingest/query/lint", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const content = await readFile(join(root, "AGENT-workflows.md"), "utf8");
    expect(content).toContain("Ingest");
    expect(content).toContain("Query");
    expect(content).toContain("Lint");
  });

  it("generates AGENT-writing.md with tags per domain", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const content = await readFile(join(root, "AGENT-writing.md"), "utf8");
    expect(content).toContain("写作规范");
    expect(content).toContain("技术学习");
    expect(content).toContain("工作");
    // Should include domain-level tags
    expect(content).toContain("tech");
    expect(content).toContain("work");
  });

  it("generates README.md", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const content = await readFile(join(root, "README.md"), "utf8");
    expect(content).toContain("LLM Wiki");
    expect(content).toContain("技术学习");
    expect(content).toContain("raw/");
  });

  it("generates a vault gitignore for local noise files", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });

    const content = await readFile(join(root, ".gitignore"), "utf8");

    expect(content).toContain(".DS_Store");
    expect(content).toContain(".obsidian/");
    expect(content).toContain("clip");
    expect(content).toContain("cache/");
  });

  it("generates wiki index, log, hot pages", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const indexMd = await readFile(join(root, "wiki/index.md"), "utf8");
    expect(indexMd).toContain("技术学习");
    expect(indexMd).toContain("_暂无内容。_");

    const logMd = await readFile(join(root, "wiki/log.md"), "utf8");
    expect(logMd).toContain("操作日志");
    expect(logMd).toContain("知识库初始化");

    const hotMd = await readFile(join(root, "wiki/hot.md"), "utf8");
    expect(hotMd).toContain("会话热缓存");
  });

  it("generates dashboard.md with Dataview queries and valid frontmatter", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const content = await readFile(join(root, "wiki/maps/dashboard.md"), "utf8");
    expect(content).toContain("dataview");
    expect(content).toContain("技术学习最新");
    expect(content).toContain('FROM "wiki/tech"');
    // Should have valid frontmatter
    expect(content).toContain("type: map");
    expect(content).toContain("published: false");
  });

  it("generates web-clipper template", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const content = await readFile(join(root, "templates/web-clipper.md"), "utf8");
    expect(content).toContain("{{title}}");
    expect(content).toContain("{{url}}");
  });

  it("updates .llm-wiki/config.json with domains", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    await scaffoldFiles({ root, domains });
    const config = JSON.parse(await readFile(join(root, ".llm-wiki/config.json"), "utf8"));
    expect(config.domains).toHaveLength(2);
    expect(config.domains[0].id).toBe("tech");
  });

  it("does not overwrite existing files", async () => {
    const root = await mkdtemp(join(tmpdir(), "scaffold-test-"));
    const agentPath = join(root, "AGENT.md");
    await scaffoldFiles({ root, domains: [{ id: "general", name: "通用", description: "通用" }] });
    await stat(agentPath); // exists now

    // Write custom content and re-scaffold — should NOT overwrite
    await readFile(agentPath, "utf8"); // exists, fine
    // Re-scaffold — should skip existing files
    await scaffoldFiles({ root, domains });

    // Should still be the first scaffold content (since it was created by scaffold, not human)
    // Actually both calls create content; the second should fail silently
    const content = await readFile(agentPath, "utf8");
    expect(content).toContain("通用");
  });
});
