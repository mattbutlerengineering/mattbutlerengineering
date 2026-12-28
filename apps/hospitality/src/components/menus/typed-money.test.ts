import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * `parsePriceToCents` reads a period only. Text a person typed goes through
 * `parseAmountToCents`, which also reads "12,50" and "1,500" (#14552).
 */
describe("typed money", () => {
  it("is parsed by parseAmountToCents, the only caller of the period-only parser", () => {
    const callers = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) =>
        /import[^;]*\bparsePriceToCents\b/.test(readFileSync(join(SRC, file), "utf8"))
      )
      .map((file) => relative(SRC, join(SRC, file)));

    expect(callers).toEqual(["components/events/parse-amount.ts"]);
  });
});
