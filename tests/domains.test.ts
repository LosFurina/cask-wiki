import { describe, expect, it } from "vitest";
import { parseDomainLine, parseDomainsInput, parseDomainsArg } from "../src/domains.js";

describe("parseDomainLine", () => {
  it("parses a line with name and description (Chinese comma)", () => {
    const result = parseDomainLine("tech: 技术学习，编程、架构、工具链");
    expect(result).toEqual({
      id: "tech",
      name: "技术学习",
      description: "编程、架构、工具链"
    });
  });

  it("parses a line with name and description (English comma)", () => {
    const result = parseDomainLine("tech: 技术学习, 编程、架构、工具链");
    expect(result).toEqual({
      id: "tech",
      name: "技术学习",
      description: "编程、架构、工具链"
    });
  });

  it("parses a line without comma separator", () => {
    const result = parseDomainLine("general: 通用知识库");
    expect(result).toEqual({
      id: "general",
      name: "通用知识库",
      description: "通用知识库"
    });
  });

  it("parses a line with leading spaces", () => {
    const result = parseDomainLine("  tech: 技术学习 ");
    expect(result).toEqual({
      id: "tech",
      name: "技术学习",
      description: "技术学习"
    });
  });

  it("returns null for empty lines", () => {
    expect(parseDomainLine("")).toBeNull();
    expect(parseDomainLine("   ")).toBeNull();
  });

  it("returns null for malformed lines (no colon)", () => {
    expect(parseDomainLine("justtext")).toBeNull();
  });

  it("lowercases the domain id", () => {
    const result = parseDomainLine("TECH: 技术");
    expect(result?.id).toBe("tech");
  });

  it("handles description with colons in the value part", () => {
    const result = parseDomainLine("time: 时间管理，GTD:方法论");
    expect(result).toEqual({
      id: "time",
      name: "时间管理",
      description: "GTD:方法论"
    });
  });
});

describe("parseDomainsInput", () => {
  it("parses multiple lines", () => {
    const input = `tech: 技术学习，编程、架构、工具链
work: 工作，项目管理、方案设计`;
    const result = parseDomainsInput(input);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("tech");
    expect(result[1].id).toBe("work");
  });

  it("filters out empty lines", () => {
    const input = `tech: 技术学习

work: 工作`;
    expect(parseDomainsInput(input)).toHaveLength(2);
  });

  it("returns general domain when input is empty", () => {
    const result = parseDomainsInput("");
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("general");
    expect(result[0].name).toBe("通用");
  });

  it("returns general domain when only whitespace", () => {
    const result = parseDomainsInput("   \n  \n  ");
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("general");
  });

  it("returns general domain when no valid lines", () => {
    const result = parseDomainsInput("not valid\n   \nstill no colon");
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("general");
  });
});

describe("parseDomainsArg", () => {
  it("parses comma-separated domains with names", () => {
    const result = parseDomainsArg("tech:技术学习,work:工作");
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ id: "tech", name: "技术学习", description: "技术学习" });
    expect(result[1]).toEqual({ id: "work", name: "工作", description: "工作" });
  });

  it("parses comma-separated domains with just ids", () => {
    const result = parseDomainsArg("tech,work");
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("tech");
    expect(result[1].id).toBe("work");
  });

  it("handles a single domain", () => {
    const result = parseDomainsArg("tech:技术");
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("tech");
  });

  it("filters empty parts", () => {
    const result = parseDomainsArg("tech, ,work");
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("tech");
    expect(result[1].id).toBe("work");
  });

  it("trims whitespace around parts", () => {
    const result = parseDomainsArg(" tech : 技术 , work : 工作 ");
    expect(result[0].id).toBe("tech");
    expect(result[1].id).toBe("work");
  });
});
