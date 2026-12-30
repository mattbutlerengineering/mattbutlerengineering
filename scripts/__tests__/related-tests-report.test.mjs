/** The totals that decide whether PRs may run selected tests only (#15043). */
import { describe, expect, it } from "vitest";

import { formatReport, summarizeRecords } from "../related-tests-report.mjs";

const entry = (overrides) => ({
  package: "@x/app",
  mode: "files",
  seconds: 100,
  skippableSeconds: 80,
  failed: [],
  misses: [],
  ...overrides,
});
const record = (run, ...packages) => ({ run, sha: `sha-${run}`, packages });

describe("summarizeRecords", () => {
  it("counts a run once however many legs recorded it, and lists each miss with its run", () => {
    const summary = summarizeRecords([
      record("1", entry({ failed: ["a.test.ts", "b.test.ts"], misses: ["b.test.ts"] })),
      record("1", entry({ package: "@x/api", mode: "full", skippableSeconds: 0 })),
      record("2", entry({ unhandledErrors: 2, seconds: 50, skippableSeconds: 10 })),
      record("3"),
    ]);
    expect(summary).toEqual({
      runs: 3,
      runsWithFailures: 1,
      misses: [{ run: "1", package: "@x/app", file: "b.test.ts" }],
      unhandledErrors: 2,
      packages: [
        { package: "@x/api", runs: 1, full: 1, seconds: 100, skippableSeconds: 0 },
        { package: "@x/app", runs: 2, full: 0, seconds: 150, skippableSeconds: 90 },
      ],
    });
  });
});

describe("formatReport", () => {
  it("states runs, failures, misses and the share of time that could be skipped", () => {
    const text = formatReport(
      summarizeRecords([
        record("1", entry({ failed: ["b.test.ts"], misses: ["b.test.ts"] })),
        record("2", entry()),
      ])
    );
    expect(text).toContain("2 runs, 1 with failing tests, 1 missed failure");
    expect(text).toContain("run 1: @x/app b.test.ts");
    expect(text).toMatch(/@x\/app.*2 runs.*0 in full.*160 of 200 s/);
  });
});
