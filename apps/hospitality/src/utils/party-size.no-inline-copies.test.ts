import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

/**
 * The "Other" party-size field exists in three places (NewReservationDialog, WalkInDialog,
 * WaitlistPage). One of them once guarded invalid input and the other two silently didn't —
 * the fix was porting a missed guard, not writing a new one (#party-size-other-guard). The
 * guard now lives once in `isOtherPartySizeInvalid` (party-size.ts); this test fails if a
 * component reintroduces its own copy of the check instead of importing it.
 *
 * The same three components also once duplicated the *parsing* (not just the validity check)
 * with a bare `Number(raw)` + `Number.isInteger(parsed)`, which accepts scientific notation
 * ("1e2") and hex ("0x10") as valid integers — silently turning a typo into a much larger party
 * size with no error shown. Parsing now goes through `parseOtherPartySize` (party-size.ts); this
 * test also fails if a component reintroduces that inline parsing.
 *
 * Same class again: two of the three `onChange` handlers cleared the typed text
 * (`setOtherPartySize("")`) without resetting the applied party size, so clearing the field left
 * the booking silently pinned to the last custom number with no control showing it. Each handler
 * must reset the party size as soon as `raw === ""`, before it calls `parseOtherPartySize`.
 */
const INLINE_CHECK_PATTERN = /Number\.isInteger\(Number\(otherPartySize\)\)/;
const INLINE_PARSE_PATTERN = /setOtherPartySize\(raw\)[\s\S]*?Number\.isInteger\(/;
const PARSE_WITHOUT_CLEAR_GUARD_PATTERN =
  /setOtherPartySize\(raw\);\s*\n\s*const parsed = parseOtherPartySize\(raw\);/;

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

  it("is not reparsed inline in any component", () => {
    const srcDir = join(import.meta.dirname, "..");
    const offenders = listTsxFiles(srcDir)
      .filter((path) => INLINE_PARSE_PATTERN.test(readFileSync(path, "utf8")))
      .map((path) => path.slice(srcDir.length + 1));

    expect(offenders).toEqual([]);
  });

  it("resets the party size when Other is cleared, in every component", () => {
    const srcDir = join(import.meta.dirname, "..");
    const offenders = listTsxFiles(srcDir)
      .filter((path) => PARSE_WITHOUT_CLEAR_GUARD_PATTERN.test(readFileSync(path, "utf8")))
      .map((path) => path.slice(srcDir.length + 1));

    expect(offenders).toEqual([]);
  });
});
