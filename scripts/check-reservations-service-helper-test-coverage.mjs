#!/usr/bin/env node

/**
 * Fails when a `services/reservations/src/services/*.ts` file exports
 * runtime logic (not just types), is imported from 2 or more other files in
 * the service, and has no sibling `.test.ts`.
 *
 * `occupied-tables.ts` and `closure-outcome-link.ts` sat in exactly this gap
 * until this check was added: both export small pure helpers relied on by
 * several closure/table-occupancy call sites, with nothing exercising them
 * directly. The gap looked identical to any covered file — no red test, no
 * lint error — until a wrong table-occupancy or outcome-linking result
 * reached a venue. `BASELINE` freezes the pre-existing gaps this check did
 * not fix; shrink it as each one gets a test, never grow it.
 */

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { root } from "./dep-graph-discovery.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

const SERVICE_DIR = "services/reservations/src/services";
const EXEMPT_SUFFIXES = [
  ".test.ts",
  ".d.ts",
  ".fixture.ts",
  ".fixtures.ts",
  ".test-support.ts",
  ".test-helper.ts",
];

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {string} source @returns {boolean} true when the file has runtime (non-type-only) exports */
export function hasRuntimeExport(source) {
  return (
    /^export (default )?(async )?function\b/m.test(source) ||
    /^export const \w+ = (async )?\(/m.test(source)
  );
}

/**
 * @param {string} basename - file name without extension, e.g. "occupied-tables"
 * @param {string[]} otherSources - contents of every other non-test .ts file under the service
 * @returns {number} how many of those files import the module by name
 */
export function countImporters(basename, otherSources) {
  const pattern = new RegExp(`from ["'][./]+${basename}\\.js["']`);
  return otherSources.filter((source) => pattern.test(source)).length;
}

/**
 * @param {{ file: string, hasTest: boolean, hasRuntimeExport: boolean, importerCount: number }[]} candidates
 * @param {string[]} baseline - file names (not paths) pre-existing before this check
 * @returns {string[]} untested shared-helper files, sorted
 */
export function findUntestedSharedHelpers(candidates, baseline) {
  const baselined = new Set(baseline);
  return candidates
    .filter(
      (c) => c.hasRuntimeExport && !c.hasTest && c.importerCount >= 2 && !baselined.has(c.file)
    )
    .map((c) => c.file)
    .sort(byCodeUnit);
}

/**
 * Builds the real candidate list from disk.
 *
 * @param {string} repoRoot
 * @returns {{ file: string, hasTest: boolean, hasRuntimeExport: boolean, importerCount: number }[]}
 */
export function buildCandidates(repoRoot) {
  const dir = join(repoRoot, SERVICE_DIR);
  const entries = readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !EXEMPT_SUFFIXES.some((s) => f.endsWith(s)))
    .sort(byCodeUnit);

  const sources = new Map(entries.map((f) => [f, readFileSync(join(dir, f), "utf8")]));

  return entries.map((file) => {
    const basename = file.replace(/\.ts$/, "");
    const otherSources = entries.filter((f) => f !== file).map((f) => sources.get(f) ?? "");
    return {
      file,
      hasTest: existsSync(join(dir, `${basename}.test.ts`)),
      hasRuntimeExport: hasRuntimeExport(sources.get(file) ?? ""),
      importerCount: countImporters(basename, otherSources),
    };
  });
}

// Pre-existing gaps this check did not fix (shrink only; never add to this list).
export const BASELINE = [
  "availability-config-plan-v2.ts",
  "availability-config-rows-v2.ts",
  "availability-config-shared.ts",
  "availability-snapshot-shared.ts",
  "availability-snapshot-v2.ts",
  "big-table-jobs.ts",
  "closure-command-v2.ts",
  "hold-expiry.ts",
  "lapse-candidates.ts",
  "party-has-left.ts",
  "sweep-timer.ts",
  "venue-phone-country.ts",
];

/** @param {string} file @returns {string} */
export function formatFinding(file) {
  const testFile = file.replace(/\.ts$/, ".test.ts");
  return `${SERVICE_DIR}/${file} — no sibling ${testFile}, imported by 2+ other files`;
}

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit not unit tests */
const isMain =
  process.argv[1] &&
  process.argv[1].endsWith("check-reservations-service-helper-test-coverage.mjs");

if (isMain) {
  const findings = findUntestedSharedHelpers(buildCandidates(root), BASELINE);

  process.exit(
    runCheck({
      name: "reservations service-helper test coverage",
      findings,
      formatFinding,
      passMessage: "PASS: every shared reservations service helper beyond the baseline has a test.",
      failMessage:
        "FAIL: a shared services/reservations/src/services helper has no test.\n" +
        "Add the missing test file, or add it to BASELINE in scripts/check-reservations-service-helper-test-coverage.mjs if it's pre-existing debt — see that file for the rule.",
    })
  );
}
/* c8 ignore stop */
