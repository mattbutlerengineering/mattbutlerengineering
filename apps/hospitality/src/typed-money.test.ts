import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));

/**
 * The only files that turn a major-unit number into minor units. Money typed by hand goes through
 * `parseAmountToCents` instead: a number field drops the comma of "12,50" and reads 1250 (#14777).
 */
const ALLOWED = [
  "components/availability/DepositPolicyCard.tsx", // parses its own text with a strict pattern
  "components/golden-hour/golden-hour.tsx", // formats a stored amount
  "components/menus/price.ts", // the parser itself
  "utils/format.ts", // the definition
];

describe("typed money", () => {
  it("is not converted to minor units outside the parsers", () => {
    const callers = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) => readFileSync(join(SRC, file), "utf8").includes("majorToMinorUnits("))
      .map((file) => relative(SRC, join(SRC, file)).replaceAll("\\", "/"))
      .sort();

    expect(callers).toEqual(ALLOWED);
  });
});
