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
    // `before` as well as `baseline`: the name is cosmetic, the race is not,
    // and the in-test assertion below starts at four spaces, so a describe-time
    // `const before = …` would otherwise escape both checks.
    const describeTime = SOURCE.split("\n").filter((l) =>
      /^ {2}const (before|baseline) = withTurboProbeLock\(/.test(l)
    );
    // The one remaining describe-time read is the A/B/A restore check of the
    // first describe, which compares against its own later locked read.
    expect(describeTime.length).toBeLessThanOrEqual(1);
  });

  /**
   * The assertion above matches the describe-time shape only (two-space
   * indent), so an in-test baseline (`const before = withTurboProbeLock(() =>
   * …)`, compared with a hash a SECOND `withTurboProbeLock` call produced)
   * slipped past it and kept the #12229 race alive in the app-typecheck and
   * app-build probes. The property is the same either way: a baseline must
   * never be read under a lock the mutation does not share, whatever the
   * variable is called.
   */
  it("no in-test baseline is read under a lock of its own", () => {
    const inTest = SOURCE.split("\n").filter((l) =>
      /^ {4,}const (before|baseline) = withTurboProbeLock\(/.test(l)
    );
    expect(inTest).toEqual([]);
  });

  /**
   * Pins the batched-snapshot shape the app-typecheck probes use: baseline,
   * every per-file mutation and the A/B/A restore read inside ONE lock, so
   * the whole matrix is consistent and no reader can interleave.
   */
  it("defines a single-lock snapshot helper for the app-typecheck probes", () => {
    expect(SOURCE).toMatch(/function readPackageTestProbeSnapshot\(\)/);
    expect(SOURCE).toMatch(
      /function typecheckProbes\(\)\s*\{\s*return packageTestProbes\(\)\.typecheck;\s*\}/
    );
    expect(SOURCE).toMatch(/const hashes = appendProbes\([\s\S]*allTypecheckHashes[\s\S]*\);/);
    expect(SOURCE).toMatch(/const typecheck = \{\s*baseline: fullBaseline,/);
  });
});
