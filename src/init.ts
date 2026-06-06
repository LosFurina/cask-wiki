import { mkdir } from "node:fs/promises";
import { ensureGitRepository } from "./git.js";
import { scaffoldFiles } from "./scaffold.js";
import type { DomainDef } from "./domains.js";

export { interactivelyReadDomains } from "./domains.js";

const defaultDomain: DomainDef = { id: "general", name: "通用", description: "通用知识库" };

const sharedDirectories = [
  "wiki/maps",
  "schema",
  "templates",
  ".llm-wiki"
];

function domainDirectories(domainId: string): string[] {
  return [
    `raw/${domainId}/articles`,
    `raw/${domainId}/papers`,
    `raw/${domainId}/transcripts`,
    `raw/${domainId}/data`,
    `raw/${domainId}/assets`,
    `wiki/${domainId}/sources`,
    `wiki/${domainId}/concepts`,
    `wiki/${domainId}/entities`,
    `wiki/${domainId}/comparisons`,
    `wiki/${domainId}/maps`
  ];
}

export async function ensureDomainStructure(root: string, domainId: string): Promise<void> {
  for (const directory of domainDirectories(domainId)) {
    await mkdir(`${root}/${directory}`, { recursive: true });
  }
}

export async function initVault(root: string, domains?: DomainDef[]): Promise<void> {
  const resolvedDomains = domains ?? [defaultDomain];
  await mkdir(root, { recursive: true });
  await ensureGitRepository(root);

  // Create shared directories
  for (const directory of sharedDirectories) {
    await mkdir(`${root}/${directory}`, { recursive: true });
  }

  // Create per-domain directories
  for (const domain of resolvedDomains) {
    await ensureDomainStructure(root, domain.id);
  }

  // Generate all vault content files
  await scaffoldFiles({ root, domains: resolvedDomains });
}
