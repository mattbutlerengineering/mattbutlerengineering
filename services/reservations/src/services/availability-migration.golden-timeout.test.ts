import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Pins the per-case timeout on the golden suite's parameterized `it(...)` call
 * (#12664: it hit vitest's 15s default once the full suite ran it under load,
 * fixed in #12665 by passing an explicit 60s). That PR named no fix-protocol
 * §4b mechanism, so a later edit could quietly drop the timeout argument (or
 * shrink it) and reintroduce the same flake. Anchored on the `compared`
 * vacuous-pass guard immediately before it, which is not expected to move.
 */
const GOLDEN_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "availability-migration.golden.test.ts"
);
const MIN_TIMEOUT_MS = 60_000;

describe("availability-migration.golden.test.ts per-case timeout", () => {
  it("keeps the parameterized case's it() timeout at or above 60s (#12664)", () => {
    const source = readFileSync(GOLDEN_FILE, "utf8");
    const match =
      /expect\(compared\)\.toBeGreaterThan\(0\);[\s\S]{0,300}?\},\s*(\d[\d_]*)\s*\)/.exec(source);
    if (match === null) {
      expect.fail("no explicit it() timeout found after the vacuous-pass guard");
    }
    const timeoutMs = Number(match[1]!.replace(/_/g, ""));
    expect(timeoutMs).toBeGreaterThanOrEqual(MIN_TIMEOUT_MS);
  });
});
