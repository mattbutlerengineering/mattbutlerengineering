import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A test that writes a fixture into a real package's tracked source tree must
 * hold the turbo probe lock for as long as that fixture exists.
 *
 * Turbo folds a dependency's task hash into its dependents, so a file written
 * under a workspace package's own tree moves far more than that package's
 * hash. Measured 2026-12-15: one fixture in `packages/availability/src` moved
 * `@mbe/availability#build`, `@mbe/agent-service#test`, `@mbe/hospitality#test`
 * and `@mbe/reservations-service#test`, and restored exactly on removal.
 *
 * `turbo-task-inputs.test.mjs`'s docs-hash probes read their baseline and
 * their mutated hash back to back under their OWN lock (#12229), which is
 * necessary but not sufficient: a writer holding no lock at all can still land
 * between those two reads, and the probe then fails an invariant that is
 * perfectly intact. Three such failures were reproduced locally in this suite
 * before these writers took the lock.
 */
const TESTS_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * Takes a real workspace package directory as its `cwd` AND writes the fixture
 * inside it.
 *
 * Both halves are required. A test that merely resolves a package path to run
 * a script from it, and writes its fixtures to `mkdtempSync(tmpdir())`,
 * dirties nothing turbo hashes (`rialto-plugin-hook.test.mjs`), so it is not
 * covered here.
 */
const TRACKED_PACKAGE_CWD =
  /const cwd = (?:join|resolve)\(\s*import\.meta\.dirname,\s*"\.\.\/\.\.\/(?:apps|packages|services)\//;
const WRITES_INSIDE_CWD = /const file = join\(cwd, rel\);[\s\S]*?writeFileSync\(\s*file\s*,/;

const testFiles = readdirSync(TESTS_DIR)
  .filter((name) => name.endsWith(".test.mjs"))
  .map((name) => ({ name, source: readFileSync(join(TESTS_DIR, name), "utf8") }));

const writers = testFiles.filter(
  ({ source }) => TRACKED_PACKAGE_CWD.test(source) && WRITES_INSIDE_CWD.test(source)
);

describe("fixtures written into tracked package sources hold the probe lock", () => {
  it("finds the suite's own test files (the probe itself works)", () => {
    expect(testFiles.length).toBeGreaterThan(100);
  });

  it("still recognises the writers it is meant to cover", () => {
    // A rename that made the pattern match nothing would otherwise pass below.
    expect(writers.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["react-lint-rules.test.mjs", "typescript-lint-rules.test.mjs"])
    );
  });

  it("every writer of a tracked-source fixture takes withTurboProbeLock", () => {
    const unlocked = writers
      .filter(({ source }) => !source.includes("withTurboProbeLock("))
      .map(({ name }) => name);
    expect(unlocked).toEqual([]);
  });
});
