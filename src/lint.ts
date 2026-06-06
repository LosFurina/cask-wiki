import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import fg from "fast-glob";
import type { Diagnostic } from "./diagnostics.js";
import { relativePosix } from "./paths.js";
import { validateWikiPage } from "./schema.js";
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

export async function lintVault(root: string, options: LintOptions = {}): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];
  const referencedSources = new Set<string>();
  const changedFileSet = new Set(options.changedFiles ?? []);
  const wikiFiles = options.mode === "changed"
    ? [...changedFileSet].filter((path) => path.startsWith("wiki/") && path.endsWith(".md"))
    : await fg("wiki/**/*.md", { cwd: root, onlyFiles: true });

  for (const wikiPath of wikiFiles) {
    if (managementPages.has(wikiPath)) {
      continue;
    }

    const absoluteWikiPath = join(root, wikiPath);
    const markdown = await readFile(absoluteWikiPath, "utf8");
    const validation = validateWikiPage(markdown, wikiPath);
    diagnostics.push(...validation.diagnostics);

    if (validation.page) {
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

  const rawFiles = options.mode === "changed"
    ? [...changedFileSet].filter((path) => path.startsWith("raw/") && path.endsWith(".md"))
    : await fg("raw/**/*.md", { cwd: root, onlyFiles: true });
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
