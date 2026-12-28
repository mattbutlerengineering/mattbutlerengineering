import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Stored amounts are in the currency's minor unit (whole yen for JPY), so a money
// formatter that divides by 100 shows 1/100 of the amount for JPY and KRW.
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FIXED_DIVISOR = /\.format\([^;]*?\/\s*100\b/;

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "generated") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !name.includes(".test.") ? [path] : [];
  });
}

describe("money formatters read the currency's minor unit", () => {
  it("never divides a stored amount by a fixed 100 where it formats currency", () => {
    const offenders = ["apps", "services", "packages"]
      .flatMap((group) => readdirSync(join(ROOT, group)).map((name) => join(ROOT, group, name)))
      // Rialto and its example pages have no venue currency of their own (USD only).
      .filter((pkg) => !/\/rialto(-web)?$/.test(pkg))
      .flatMap((pkg) => {
        try {
          return sources(join(pkg, "src"));
        } catch {
          return [];
        }
      })
      .filter((file) => FIXED_DIVISOR.test(readFileSync(file, "utf8")))
      .map((file) => relative(ROOT, file));

    expect(offenders).toEqual([]);
  });
});
