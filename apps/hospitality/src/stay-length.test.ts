import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = dirname(fileURLToPath(import.meta.url));

/**
 * `utils/stay-minutes.ts` is the one place that asks how long a party stays, so every staff
 * screen falls back to the venue's own booking length until its hours have loaded. A screen that
 * asks the engine itself brings its own fallback, and the New reservation dialog's was a flat 90
 * minutes (#15536).
 */
describe("how long a party stays", () => {
  it("is asked of the engine only through utils/stay-minutes.ts", () => {
    const callers = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
      .map((name) => join(SRC, name))
      .filter((file) => readFileSync(file, "utf8").includes("turnMinutesAtV2"))
      .map((file) => relative(SRC, file).replaceAll("\\", "/"));

    expect(callers).toEqual(["utils/stay-minutes.ts"]);
  });
});
