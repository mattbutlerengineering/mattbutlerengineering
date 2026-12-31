import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard (#15567): any site that evaluates `evaluateCancellationFee`
 * against the venue's policy must overlay `withAcceptedTerms` first, so a
 * guest's accepted Big Table terms (#15534) are never silently superseded by
 * a venue policy change made after the guest accepted. A new fee-resolution
 * path that reads `venueService.getPolicyById` straight into
 * `evaluateCancellationFee`, skipping the overlay, fails this test.
 */
const srcDir = dirname(fileURLToPath(import.meta.url));

function sourceFiles(): string[] {
  return readdirSync(srcDir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => join(srcDir, name));
}

describe("evaluateCancellationFee call sites overlay accepted event terms", () => {
  it("every file calling evaluateCancellationFee also calls withAcceptedTerms", () => {
    const offenders = sourceFiles().filter((file) => {
      const source = readFileSync(file, "utf8");
      return source.includes("evaluateCancellationFee(") && !source.includes("withAcceptedTerms(");
    });

    expect(offenders).toEqual([]);
  });
});
