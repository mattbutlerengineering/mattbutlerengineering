import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import allowlist from "./hook-test-coverage-allowlist.json" with { type: "json" };

/**
 * Every `useXxx` hook gets a sibling test file (`useXxx.test.ts(x)`, or a
 * suffixed variant like `useXxx.today.test.tsx`). `hook-test-coverage-allowlist.json`
 * lists today's debt, one file per line with a reason; entries only shrink.
 */
const files = readdirSync(import.meta.dirname);
const hookFiles = files.filter((f) => /^use[A-Z]\w*\.tsx?$/.test(f) && !f.includes(".test."));
const testFiles = files.filter((f) => f.includes(".test."));

function hasTest(hookFile: string): boolean {
  const base = hookFile.replace(/\.tsx?$/, "");
  return testFiles.some(
    (t) => t === `${base}.test.ts` || t === `${base}.test.tsx` || t.startsWith(`${base}.`)
  );
}

describe("hook test coverage", () => {
  it("every hook file not in the allowlist has a sibling test", () => {
    const untested = hookFiles.filter((f) => !hasTest(f) && !(f in allowlist));
    expect(untested).toEqual([]);
  });

  it("every allowlist entry still lacks a test (no stale entries)", () => {
    const stale = Object.keys(allowlist).filter((f) => hasTest(f));
    expect(stale).toEqual([]);
  });
});
