import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import type { Diagnostic } from "./diagnostics.js";
import { relativePosix } from "./paths.js";
import { validateWikiPage, type WikiPage } from "./schema.js";
import { domainFromRawPath } from "./agent.js";

const wikilinkPattern = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const managementPages = new Set(["wiki/index.md", "wiki/log.md", "wiki/hot.md", "wiki/maps/dashboard.md"]);

export interface LintOptions {
  mode?: "full" | "changed";
  changedFiles?: string[];
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function expectedTypeFromPath(path: string): WikiPage["type"] | undefined {
  if (path.includes("/sources/")) return "source";
  if (path.includes("/concepts/")) return "concept";
  if (path.includes("/entities/")) return "entity";
  if (path.includes("/comparisons/")) return "comparison";
  if (path.includes("/maps/")) return "map";
  return undefined;
}

function semanticDiagnostics(page: WikiPage, body: string, path: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const expectedType = expectedTypeFromPath(path);
  if (expectedType && page.type !== expectedType) {
    diagnostics.push({
      severity: "warning",
      code: "page.type_path_mismatch",
      message: `page type ${page.type} does not match path section ${expectedType}`,
      path
    });
  }

  if (page.published && page.visibility !== "public") {
    diagnostics.push({
      severity: "warning",
      code: "publish.visibility_mismatch",
      message: "published pages should use visibility: public",
      path
    });
  }

  if (new Date(page.updated).getTime() < new Date(page.created).getTime()) {
    diagnostics.push({
      severity: "warning",
      code: "date.updated_before_created",
      message: "updated must not be earlier than created",
      path
    });
  }

  if (body.replace(/^#.*$/gm, "").trim().length === 0) {
    diagnostics.push({
      severity: "warning",
      code: "body.empty",
      message: "wiki page body is empty",
      path
    });
  }

  for (const sourcePath of page.sources) {
    const sourceDomain = domainFromRawPath(sourcePath);
    if (sourceDomain && !page.domain.includes(sourceDomain)) {
      diagnostics.push({
        severity: "warning",
        code: "source.domain_mismatch",
        message: `source domain ${sourceDomain} is not listed in page domains`,
        path
      });
    }
  }

  return diagnostics;
}

export async function lintVault(root: string, options: LintOptions = {}): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];
  const referencedSources = new Set<string>();
  const changedFileSet = new Set(options.changedFiles ?? []);
  const wikiFiles = options.mode === "changed"
    ? [...changedFileSet].filter((path) => path.startsWith("wiki/") && path.endsWith(".md"))
    : await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
  const rawFiles = options.mode === "changed"
    ? [...changedFileSet].filter((path) => path.startsWith("raw/") && path.endsWith(".md"))
    : await fg("raw/**/*.md", { cwd: root, onlyFiles: true });

  for (const wikiPath of wikiFiles) {
    if (managementPages.has(wikiPath)) {
      continue;
    }

    const absoluteWikiPath = join(root, wikiPath);
    const markdown = await readFile(absoluteWikiPath, "utf8");
    const validation = validateWikiPage(markdown, wikiPath);
    diagnostics.push(...validation.diagnostics);

    if (validation.page) {
      diagnostics.push(...semanticDiagnostics(validation.page, validation.body, wikiPath));

      for (const sourcePath of validation.page.sources) {
        referencedSources.add(sourcePath);
        if (!(await exists(join(root, sourcePath)))) {
          diagnostics.push({
            severity: "error",
            code: "source.missing",
            message: `source path does not exist: ${sourcePath}`,
            path: wikiPath
          });
        }
      }

      for (const relatedPath of validation.page.related) {
        if (!(await exists(join(root, relatedPath)))) {
          diagnostics.push({
            severity: "warning",
            code: "related.missing",
            message: `related path does not exist: ${relatedPath}`,
            path: wikiPath
          });
        }
      }
    }

    for (const match of markdown.matchAll(wikilinkPattern)) {
      const target = match[1];
      if (target.startsWith("wiki/") && !(await exists(join(root, target)))) {
        diagnostics.push({
          severity: "warning",
          code: "wikilink.missing",
          message: `wikilink target does not exist: ${target}`,
          path: wikiPath
        });
      }
    }
  }

  if (options.mode === "changed" && rawFiles.length > 0) {
    const allWikiFiles = await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });
    for (const wikiPath of allWikiFiles) {
      if (managementPages.has(wikiPath)) {
        continue;
      }
      const markdown = await readFile(join(root, wikiPath), "utf8");
      const validation = validateWikiPage(markdown, wikiPath);
      if (validation.page) {
        for (const sourcePath of validation.page.sources) {
          referencedSources.add(sourcePath);
        }
      }
    }
  }

  const rawDomains = new Set(
    rawFiles
      .map((path) => domainFromRawPath(path))
      .filter((domain): domain is string => Boolean(domain))
  );
  for (const domain of rawDomains) {
    if (!(await exists(join(root, "wiki", domain)))) {
      diagnostics.push({
        severity: "warning",
        code: "domain.wiki_missing",
        message: `raw domain has no matching wiki domain directory: ${domain}`,
        path: `raw/${domain}`
      });
    }
  }

  for (const rawPath of rawFiles) {
    if (!referencedSources.has(rawPath)) {
      diagnostics.push({
        severity: "warning",
        code: "raw.uningested",
        message: `raw file is not referenced by any wiki page: ${rawPath}`,
        path: rawPath
      });
    }
  }

  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    path: relativePosix(root, join(root, diagnostic.path))
  }));
}

const p0Codes = new Set(["schema.invalid", "schema.source_count_mismatch", "source.missing"]);
const p1Codes = new Set(["related.missing", "wikilink.missing", "domain.wiki_missing"]);
const p2Codes = new Set(["raw.uningested"]);

function classifyDiagnostic(d: Diagnostic): "p0" | "p1" | "p2" {
  if (p0Codes.has(d.code)) return "p0";
  if (p1Codes.has(d.code)) return "p1";
  if (p2Codes.has(d.code)) return "p2";
  return d.severity === "error" ? "p0" : "p1";
}

function countByDomain(diagnostics: Diagnostic[], wikiFiles: string[]): string {
  const domainMap = new Map<string, { pages: Set<string>; errors: number; warnings: number }>();
  for (const wikiPath of wikiFiles) {
    const parts = wikiPath.split("/");
    if (parts.length >= 3 && parts[0] === "wiki") {
      const domain = parts[1];
      if (!domainMap.has(domain)) {
        domainMap.set(domain, { pages: new Set(), errors: 0, warnings: 0 });
      }
      domainMap.get(domain)!.pages.add(wikiPath);
    }
  }
  for (const d of diagnostics) {
    const parts = d.path.split("/");
    const domain = parts.length >= 2 ? parts[1] : "?";
    const entry = domainMap.get(domain) ?? domainMap.get("general");
    if (entry) {
      if (d.severity === "error") entry.errors++;
      else entry.warnings++;
    }
  }
  const rows = Array.from(domainMap.entries())
    .map(([id, data]) => `| ${id} | ${data.pages.size} | 0 | ${data.errors} | ${data.warnings} |`)
    .join("\n");
  return `| 域 | 页面数 | 来源数 | Errors | Warnings |\n|---|---|---|---|---|\n${rows}`;
}

export function formatLintReport(diagnostics: Diagnostic[], wikiFiles: string[]): string {
  const date = new Date().toISOString().slice(0, 10);
  const grouped = { p0: [] as Diagnostic[], p1: [] as Diagnostic[], p2: [] as Diagnostic[] };
  for (const d of diagnostics) {
    grouped[classifyDiagnostic(d)].push(d);
  }

  const sections = ["p0", "p1", "p2"] as const;
  const sectionLabels: Record<string, string> = {
    p0: "P0 — 数据完整性",
    p1: "P1 — 知识图谱健康",
    p2: "P2 — 内容质量",
  };

  const reportSections = sections.map((key) => {
    const items = grouped[key];
    const header = `## ${sectionLabels[key]} (${items.length} issues)`;
    if (items.length === 0) {
      return `${header}\n_无问题_`;
    }
    const bulletList = items
      .map((d) => {
        const icon = d.severity === "error" ? "❌" : "⚠️";
        return `- ${icon} \`${d.code}\`: ${d.message} (${d.path})`;
      })
      .join("\n");
    return `${header}\n${bulletList}`;
  });

  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length;

  return `# Wiki Lint Report — ${date}

## 域统计
${countByDomain(diagnostics, wikiFiles)}

${reportSections.join("\n\n")}

## Summary
- Errors: ${errors}\n- Warnings: ${warnings}\n`;
}
