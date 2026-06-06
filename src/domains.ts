import * as readline from "node:readline/promises";
import { stdin as processStdin, stdout as processStdout } from "node:process";

export interface DomainDef {
  id: string;
  name: string;
  description: string;
}

const domainLinePattern = /^\s*(\S+)\s*:\s*(.+)$/;

/**
 * Parse a line like "tech: 技术学习，编程、架构、工具链"
 * into { id: "tech", name: "技术学习", description: "编程、架构、工具链" }
 * If no explicit name/desc split, use id as name and everything after : as description.
 */
export function parseDomainLine(line: string): DomainDef | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const match = trimmed.match(domainLinePattern);
  if (!match) return null;
  const id = match[1].toLowerCase();
  const rest = match[2].trim();
  // Try splitting on first Chinese or English comma for name vs description
  const commaIdx =
    rest.indexOf("，") !== -1 ? rest.indexOf("，") : rest.indexOf(",");
  let name: string;
  let description: string;
  if (commaIdx !== -1) {
    name = rest.slice(0, commaIdx).trim();
    description = rest.slice(commaIdx + 1).trim();
  } else {
    name = rest;
    description = rest;
  }
  return { id, name, description };
}

export function parseDomainsInput(input: string): DomainDef[] {
  const domains = input
    .split("\n")
    .map((line) => parseDomainLine(line.trim()))
    .filter((d): d is DomainDef => d !== null);

  if (domains.length === 0) {
    return [{ id: "general", name: "通用", description: "通用知识库" }];
  }
  return domains;
}

export function parseDomainsArg(arg: string): DomainDef[] {
  return arg
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const colonIdx = part.indexOf(":");
      if (colonIdx === -1) {
        return { id: part.toLowerCase(), name: part, description: part };
      }
      const id = part.slice(0, colonIdx).trim().toLowerCase();
      const name = part.slice(colonIdx + 1).trim();
      return { id, name, description: name };
    });
}

export async function interactivelyReadDomains(): Promise<DomainDef[]> {
  const rl = readline.createInterface({
    input: processStdin,
    output: processStdout
  });

  try {
    const lines: string[] = [];
    const firstAnswer = await rl.question(
      "输入域（每行一个，格式: id: 名称，描述），空行结束：\n" +
      "示例: tech: 技术学习，编程、架构、工具链\n" +
      "如果不分域，直接回车，我会创建默认 general 域。\n> "
    );
    if (!firstAnswer.trim()) {
      return [{ id: "general", name: "通用", description: "通用知识库" }];
    }
    lines.push(firstAnswer);

    while (true) {
      const line = await rl.question("> ");
      if (!line.trim()) break;
      lines.push(line);
    }

    return parseDomainsInput(lines.join("\n"));
  } finally {
    rl.close();
  }
}
