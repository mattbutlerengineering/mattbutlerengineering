import { readFileSync, readdirSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `data-date` is a shared Playwright locator hook across the availability views. #12634
 * (WeekChanges's holiday row, fixed in #12639) put it on a second element that could render
 * beside the calendar cell for the same date, so `[data-date="..."]` matched two elements and
 * broke strict-mode locators; the fix renamed the holiday row's attribute to
 * `data-holiday-date`. A selector string (`[data-date="${iso}"]`) is a reader, not an owner, so
 * this only counts a literal JSX attribute assignment (`data-date={` or `data-date="`), never a
 * bracketed selector.
 */
const SRC = resolve(import.meta.dirname, "../../..", "src");
const KNOWN_OWNERS = [
  "components/availability/AvailabilityCalendar.tsx",
  "components/availability/AvailabilityAgenda.tsx",
].sort();

const ATTRIBUTE_ASSIGNMENT = /(?<!\[)data-date=/;

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    if (![".ts", ".tsx"].includes(extname(entry.name))) return [];
    // A test only ever reads `data-date` through a bracketed selector, never assigns it; this
    // file's own source literally contains the string "data-date=" (in the regex and this
    // comment), so excluding every *.test.ts(x) keeps the scan from matching itself.
    return /\.test\.tsx?$/.test(entry.name) ? [] : [path];
  });
}

function ownersOfDataDate(): string[] {
  return tsxFiles(SRC)
    .filter((path) => ATTRIBUTE_ASSIGNMENT.test(readFileSync(path, "utf8")))
    .map((path) => relative(SRC, path))
    .sort();
}

describe("data-date stays a locator hook only the calendar cell and the agenda row own", () => {
  it("finds the known owners (the probe itself works)", () => {
    expect(ownersOfDataDate()).toEqual(expect.arrayContaining(KNOWN_OWNERS));
  });

  it("no third file assigns the data-date attribute", () => {
    expect(ownersOfDataDate()).toEqual(KNOWN_OWNERS);
  });
});
