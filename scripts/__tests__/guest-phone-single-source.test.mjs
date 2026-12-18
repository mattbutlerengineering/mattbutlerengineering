/**
 * "Is this phone number long enough to be real" (strip non-digits, require at least 7)
 * used to be hand-copied independently in the reservations API
 * (`waitlist-notifier.ts`'s `validatePhone`) and six hospitality client files
 * (`GuestDetailsForm`, `WaitlistJoinView`, `NewReservationDialog`, `WaitlistPage`,
 * `useTextGuest`'s `hasUsablePhone`, and the Add Guest / guest-drawer zod schemas) —
 * each carrying a comment claiming it "mirrors" the others, never checked. The sibling
 * guest-email check has exactly this guard (`guest-email.test.ts`, #9996); phone did not.
 *
 * `packages/types/src/schemas/guest-phone.ts`'s `isValidGuestPhone` is now the one
 * implementation; every caller above delegates to it. This test fails the moment a new
 * file under `packages/types/src`, `services/reservations/src` or `apps/hospitality/src`
 * reimplements the same digit-count check instead of importing `isValidGuestPhone`.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// The literal substrings of the duplicated idiom, as they appear written out in source
// (not as a RegExp — a plain substring check, so this cannot misfire on unrelated regexes).
const DIGIT_STRIP = String.raw`replace(/\D/g, "")`;
const MIN_LENGTH_CHECK = ">= 7";

const CANONICAL = "packages/types/src/schemas/guest-phone.ts";

const SCAN_ROOTS = ["packages/types/src", "services/reservations/src", "apps/hospitality/src"];

function listSourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      files.push(...listSourceFiles(path));
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.includes(".test.")) {
      files.push(path);
    }
  }
  return files;
}

function reimplementsPhoneCheck(text) {
  return text.includes(DIGIT_STRIP) && text.includes(MIN_LENGTH_CHECK);
}

describe("isValidGuestPhone has a single source", () => {
  it("no other file reimplements the digit-count phone check", () => {
    const offenders = SCAN_ROOTS.flatMap((scanRoot) =>
      listSourceFiles(resolve(ROOT, scanRoot))
        .map((path) => relative(ROOT, path))
        .filter((path) => path !== CANONICAL)
        .filter((path) => reimplementsPhoneCheck(readFileSync(resolve(ROOT, path), "utf-8")))
    );

    expect(offenders).toEqual([]);
  });
});
