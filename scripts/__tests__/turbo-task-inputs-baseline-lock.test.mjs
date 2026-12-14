import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Pins #12229: a docs-hash probe must read its baseline and its mutated hash
 * back to back under ONE `withTurboProbeLock` call. A baseline read once at
 * describe time and compared with a hash computed later races any other worker
 * that edits a hashed input in between (release PR #12196 failed this way).
 */
const SOURCE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "turbo-task-inputs.test.mjs"),
  "utf8"
);

describe("turbo-task-inputs probes read baseline and mutation under one lock", () => {
  it("defines a single-lock helper that returns both hashes", () => {
    expect(SOURCE).toMatch(/function probeAgainstBaseline\(target, fn\)/);
    expect(SOURCE).toMatch(
      /withTurboProbeLock\(\(\) => \(\{\s*baseline: fn\(\),\s*mutated: appendProbe\(target, fn\),?\s*\}\)\)/
    );
  });

  it("no docs-hash describe takes a describe-time baseline", () => {
    const describeTime = SOURCE.split("\n").filter((l) =>
      /^ {2}const baseline = withTurboProbeLock\(/.test(l)
    );
    // The one remaining describe-time read is the A/B/A restore check of the
    // first describe, which compares against its own later locked read.
    expect(describeTime.length).toBeLessThanOrEqual(1);
  });
});
