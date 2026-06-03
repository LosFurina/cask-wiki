import { relative, sep } from "node:path";

export function toPosixPath(path: string): string {
  return path.split(sep).join("/");
}

export function relativePosix(from: string, to: string): string {
  return toPosixPath(relative(from, to));
}
