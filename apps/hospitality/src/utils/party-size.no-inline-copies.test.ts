import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

/**
 * The "Other" party-size field exists in three places (NewReservationDialog, WalkInDialog,
 * WaitlistPage). One of them once guarded invalid input and the other two silently didn't —
 * the fix was porting a missed guard, not writing a new one (#party-size-other-guard). The
 * guard now lives once in `isOtherPartySizeInvalid` (party-size.ts); this test fails if a
 * component reintroduces its own copy of the check instead of importing it.
 */
const INLINE_CHECK_PATTERN = /Number\.isInteger\(Number\(otherPartySize\)\)/;

function listTsxFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listTsxFiles(path));
    else if (entry.name.endsWith(".tsx") && !entry.name.includes(".test.")) files.push(path);
  }
  return files;
}

describe("Other party-size invalid check has one implementation", () => {
  it("is not duplicated inline in any component", () => {
    const srcDir = join(import.meta.dirname, "..");
    const offenders = listTsxFiles(srcDir)
      .filter((path) => INLINE_CHECK_PATTERN.test(readFileSync(path, "utf8")))
      .map((path) => path.slice(srcDir.length + 1));

    expect(offenders).toEqual([]);
  });
});
