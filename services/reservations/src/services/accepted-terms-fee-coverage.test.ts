import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard (#15567, widened by #15576): any site that evaluates
 * `evaluateCancellationFee` against the venue's policy must overlay
 * `withAcceptedTerms` first, so a guest's accepted Big Table terms (#15534)
 * are never silently superseded by a venue policy change made after the
 * guest accepted. A new fee-resolution path that reads
 * `venueService.getPolicyById` straight into `evaluateCancellationFee`,
 * skipping the overlay, fails this test. Covers both `src/services` (the
 * deposit-resolution paths) and `src/routes` (the guest-agent's fee quote,
 * #15576) — the two places this call has been found so far.
 */
const servicesDir = dirname(fileURLToPath(import.meta.url));
const routesDir = join(servicesDir, "..", "routes");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => join(dir, name));
}

describe("evaluateCancellationFee call sites overlay accepted event terms", () => {
  it("every file calling evaluateCancellationFee also calls withAcceptedTerms", () => {
    const offenders = [...sourceFiles(servicesDir), ...sourceFiles(routesDir)].filter((file) => {
      const source = readFileSync(file, "utf8");
      return source.includes("evaluateCancellationFee(") && !source.includes("withAcceptedTerms(");
    });

    expect(offenders).toEqual([]);
  });
});
