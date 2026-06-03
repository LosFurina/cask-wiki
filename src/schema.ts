import matter from "gray-matter";
import { z } from "zod";
import type { Diagnostic } from "./diagnostics.js";

const wikiPageSchema = z.object({
  type: z.enum(["entity", "concept", "source", "comparison", "map"]),
  domain: z.array(z.string()).min(1),
  title: z.string().min(1),
  aliases: z.array(z.string()).optional(),
  created: z.union([z.string(), z.date()]),
  updated: z.union([z.string(), z.date()]),
  sources: z.array(z.string()),
  source_count: z.number().int().nonnegative(),
  related: z.array(z.string()),
  tags: z.array(z.string()),
  status: z.enum(["active", "stub", "needs-update", "deprecated"]),
  confidence: z.enum(["high", "medium", "low"]),
  published: z.boolean(),
  visibility: z.enum(["public", "private"]),
  slug: z.string().optional(),
  human_edited: z.boolean().optional()
});

export type WikiPage = z.infer<typeof wikiPageSchema>;

export interface ValidationResult {
  page?: WikiPage;
  body: string;
  diagnostics: Diagnostic[];
}

export function validateWikiPage(markdown: string, path: string): ValidationResult {
  const parsed = matter(markdown);
  const result = wikiPageSchema.safeParse(parsed.data);
  const diagnostics: Diagnostic[] = [];

  if (!result.success) {
    diagnostics.push({
      severity: "error",
      code: "schema.invalid",
      message: result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
      path
    });
    return { body: parsed.content, diagnostics };
  }

  if (result.data.source_count !== result.data.sources.length) {
    diagnostics.push({
      severity: "error",
      code: "schema.source_count_mismatch",
      message: "source_count must equal sources.length",
      path
    });
  }

  return {
    page: result.data,
    body: parsed.content,
    diagnostics
  };
}
