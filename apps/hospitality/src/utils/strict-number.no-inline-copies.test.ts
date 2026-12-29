import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

/**
 * `booking-rules.ts`, `MemberWindowForm.tsx` and `PostVisitDelayForm.tsx` each once parsed a
 * typed numeric form field with a bare `Number(raw)` / `Number(value)`, then checked
 * `Number.isInteger` or a zod `.int()` schema on the result. That accepts scientific notation
 * ("1e2") and hex literals ("0x10") as valid integers, silently turning a typo into a much
 * larger number with no error shown — the same defect `party-size.ts` fixed for the "Other"
 * party-size field (#14737). Parsing now goes through `parseStrictNumber` (strict-number.ts);
 * this test fails if a file reintroduces the bare `Number()` parse it replaced.
 */
const FIXED_FILES: ReadonlyArray<readonly [string, RegExp]> = [
  // `withBookingRules`/`bookingRulesPatch` in the same file legitimately call `Number(raw)` on
  // already-validated input, so this pins only the removed validity-check pattern.
  [
    "../components/availability/booking-rules.ts",
    /const n = Number\(raw\);[\s\S]*?Number\.isInteger\(n\)/,
  ],
  ["../components/crm/MemberWindowForm.tsx", /Number\.NaN : Number\(value\)\)/],
  ["../components/settings/PostVisitDelayForm.tsx", /safeParse\(Number\(value\)\)/],
];

describe("strict numeric form parsing is not reverted to a bare Number() call", () => {
  for (const [relativePath, inlinePattern] of FIXED_FILES) {
    it(`${relativePath} still parses through parseStrictNumber`, () => {
      const path = join(import.meta.dirname, relativePath);
      const source = readFileSync(path, "utf8");
      expect(source).toMatch(/parseStrictNumber/);
      expect(inlinePattern.test(source)).toBe(false);
    });
  }
});
