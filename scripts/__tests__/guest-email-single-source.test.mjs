/**
 * `isValidGuestEmail` (`apps/hospitality/src/components/booking-widget/guest-email.ts`)
 * exists so every guest-facing email field agrees with the reservations API's `z.email()`
 * check instead of drifting from it (#9996). `WaitlistJoinView.tsx` still reinvented its
 * own looser `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` regex, which accepts addresses (e.g. a doubled
 * dot in the local part) the server rejects — the guest fills in the whole SlotAlert form
 * with no inline error, then gets a generic 400 after submitting.
 *
 * This test fails the moment a new file under `apps/hospitality/src` hand-rolls that same
 * simple email-shape regex instead of importing `isValidGuestEmail`.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// The literal substring of the duplicated idiom, as written in source (not a RegExp
// applied to source text — a plain substring check, so this cannot misfire on an
// unrelated regex that merely contains "@").
const EMAIL_SHAPE_IDIOM = String.raw`[^\s@]+@[^\s@]+`;

const CANONICAL = "apps/hospitality/src/components/booking-widget/guest-email.ts";

const SCAN_ROOT = "apps/hospitality/src";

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

function reimplementsEmailShapeCheck(text) {
  return text.includes(EMAIL_SHAPE_IDIOM);
}

describe("isValidGuestEmail has a single source", () => {
  it("no other file reimplements the simple email-shape regex", () => {
    const offenders = listSourceFiles(resolve(ROOT, SCAN_ROOT))
      .map((path) => relative(ROOT, path))
      .filter((path) => path !== CANONICAL)
      .filter((path) => reimplementsEmailShapeCheck(readFileSync(resolve(ROOT, path), "utf-8")));

    expect(offenders).toEqual([]);
  });
});
