import { basename } from "node:path";

export function slugFromWikiPath(path: string): string {
  return basename(path, ".md")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function titleFromWikiPath(path: string): string {
  return basename(path, ".md")
    .split("-")
    .map((part) => {
      if (/^[a-z]{2,3}$/.test(part)) {
        return part.toUpperCase();
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}
