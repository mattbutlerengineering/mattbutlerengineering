import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { SUITES } from "./fixtures/visual-defect-reproduction.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const { scripts } = JSON.parse(readFileSync(resolve(ROOT, "scripts/package.json"), "utf8"));

/**
 * A test file kept out of the coverage pass must still run.
 *
 * v8 block coverage slows every JS pixel loop in the process ~8x, so the
 * visual defect reproduction (142 whole-image decode/shift/compare cases)
 * took ~145s under `--coverage` locally against ~18s without, and timed out
 * on main (run 37416547647). Its coverage contribution is nil:
 * visual-noise-floor.mjs and visual-tolerance.mjs measure 139/177 and 52/52
 * statements with or without it. So `test:coverage` runs it in a second,
 * uninstrumented pass. This pins that the second pass exists — an exclusion
 * without it would be a gate that silently stopped running.
 *
 * The reproduction is one `.test.mjs` per suite, because vitest parallelises
 * across files and not within one, so a single file ran all three suites'
 * cases in one worker. That split is what the per-suite assertion below
 * guards: a suite whose wrapper is missing from either pass would be a whole
 * app's sensitivity check that silently stopped running.
 */
describe("scripts test:coverage exclusions", () => {
  const command = scripts["test:coverage"];
  const passes = command.split("&&").map((s) => s.trim());
  const coveragePass = passes.find((p) => p.includes("--coverage"));
  const excluded = [...coveragePass.matchAll(/--exclude\s+(\S+)/g)].map((m) => m[1]);

  it.each(SUITES)("$app's defect reproduction is excluded from the coverage pass", ({ app }) => {
    expect(excluded).toContain(`scripts/__tests__/visual-defect-reproduction-${app}.test.mjs`);
  });

  // A wrapper that names the WRONG suite satisfies every assertion above — the
  // exclusion, the file, the rerun — while its own suite's cases silently stop
  // running, with a duplicated describe title as the only tell.
  it.each(SUITES)("$app's wrapper runs its own suite, not another's", ({ app }) => {
    const wrapper = readFileSync(
      resolve(ROOT, `scripts/__tests__/visual-defect-reproduction-${app}.test.mjs`),
      "utf8"
    );
    expect(
      [...wrapper.matchAll(/describeDefectReproduction\("([^"]+)"\)/g)].map((m) => m[1])
    ).toEqual([app]);
  });

  it.each(excluded)("%s still runs in a non-coverage vitest pass", (file) => {
    expect(existsSync(resolve(ROOT, file))).toBe(true);
    const runner = passes.find(
      (p) => p.startsWith("vitest run") && !p.includes("--coverage") && p.includes(file)
    );
    expect(runner, `${file} is excluded from coverage but never run`).toBeDefined();
    // Its own junit file, so it does not overwrite the coverage pass's results.
    expect(runner).toMatch(/--outputFile\.junit=scripts\/test-results\/\S+\.xml/);
  });
});
