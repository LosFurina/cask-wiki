import { describe, expect, it } from "vitest";
import { createBufferedProgressReporter } from "../src/progress.js";

describe("progress reporter", () => {
  it("buffers progress lines", () => {
    const progress = createBufferedProgressReporter();

    progress.step("Discovering ingest targets");
    progress.detail("raw/general/articles/a.md");

    expect(progress.lines).toEqual([
      "Discovering ingest targets",
      "  raw/general/articles/a.md"
    ]);
  });

  it("can be disabled", () => {
    const progress = createBufferedProgressReporter({ quiet: true });

    progress.step("hidden");

    expect(progress.lines).toEqual([]);
  });
});
