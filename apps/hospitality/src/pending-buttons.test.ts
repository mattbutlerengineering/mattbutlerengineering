import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A button that is waiting shows it with `isLoading` and `loadingText`, which keep keyboard focus
 * (ADR-057 rule 4). Swapping the label and setting `disabled` drops it (#15547).
 */
const SWAPPED_LABEL =
  /<Button\b(?:[^<>]|=>|<[^/B])*>\s*\{\s*[\w.! ]+(?:=== "[\w-]+")?\s*\?\s*t\(\s*"[\w.]+(?:ing|processing)"\s*\)/g;

describe("pending buttons", () => {
  it("never swap their own label for a waiting one", () => {
    const files = globSync("**/*.tsx", { cwd: __dirname }).filter((f) => !f.includes(".test."));
    const offenders = files.flatMap((file) => {
      const source = readFileSync(join(__dirname, file), "utf8");
      return [...source.matchAll(SWAPPED_LABEL)].map(
        (match) => `${file}:${source.slice(0, match.index).split("\n").length}`
      );
    });
    expect(files.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
