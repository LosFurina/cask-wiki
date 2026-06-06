import type { Writable } from "node:stream";

export interface ProgressReporter {
  step(message: string): void;
  detail(message: string): void;
}

export interface BufferedProgressReporter extends ProgressReporter {
  lines: string[];
}

export interface ProgressOptions {
  quiet?: boolean;
}

export function createBufferedProgressReporter(options: ProgressOptions = {}): BufferedProgressReporter {
  const lines: string[] = [];
  return {
    lines,
    step(message: string) {
      if (!options.quiet) lines.push(message);
    },
    detail(message: string) {
      if (!options.quiet) lines.push(`  ${message}`);
    }
  };
}

export function createStreamProgressReporter(stream: Writable, options: ProgressOptions = {}): ProgressReporter {
  return {
    step(message: string) {
      if (!options.quiet) stream.write(`${message}\n`);
    },
    detail(message: string) {
      if (!options.quiet) stream.write(`  ${message}\n`);
    }
  };
}

export const nullProgressReporter: ProgressReporter = {
  step() {},
  detail() {}
};
