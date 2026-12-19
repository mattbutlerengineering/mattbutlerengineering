#!/usr/bin/env node

/**
 * Architecture fitness test for `apps/hospitality/e2e/`: the two protections
 * that READ the Playwright specs, moved out of the hospitality vitest suite.
 *
 * Why they live here and not there (mbe-dev-speed, #10180, refs #10009): root
 * `turbo.json` gives `test`/`test:coverage` a bare `$TURBO_DEFAULT$`, so all
 * 91 `e2e/*.spec.ts` files were inputs to `@mbe/hospitality#test:coverage` —
 * a 452-second, 716-file, 9,790-test suite that vitest never loads a single
 * spec into. A one-line edit to one spec moved the task hash and replayed the
 * whole suite (measured 2026-12-18: e1092fcd1f92e43b -> c9f888e761d454b1).
 * The specs are only in that hash because these two sweeps read them, so the
 * sweeps move and `apps/hospitality/turbo.json` excludes the specs.
 *
 * The protections are unchanged: same patterns, same files, same failure.
 * repo-audit runs this uncached on every code pull request, so neither can
 * replay a cached green the way a turbo task can. `turbo-task-inputs.test.mjs`
 * pins both halves — the exclusion AND this wiring — so dropping one reddens.
 *
 * 1. No UTC "today" in the E2E sources. "Today" in hospitality is the device
 *    calendar day (`utils/service-day.ts` `deviceDate`; the E2E twin is
 *    `e2e/local-day.ts` `localDay`), and every comparison it feeds is against
 *    a local `en-CA` string. A bare `toISOString().slice(0, 10)` answers the
 *    UTC day, which rolls to tomorrow at 16:00/17:00 Pacific and empties the
 *    timeline for a whole evening service. Playwright specs are the E2E
 *    "source": they build the fixtures the app filters on today. Zone-free
 *    calendar arithmetic on a `YYYY-MM-DD` already in hand is fine and is not
 *    matched: only a UTC day taken from the *current instant* is.
 * 2. The auto-discovered specs still exist. `e2e/workflow-coverage.test.ts`
 *    keeps the rest of the #3955 guard (its `testIgnore` and bare-`test:e2e`
 *    cases read `playwright.config.ts` and the workflows, not the specs); only
 *    the "%s exists in e2e/" case needed the directory listing, so only it
 *    moved here.
 *
 * Usage: node scripts/check-hospitality-e2e-specs.mjs
 * Exit code: 0 when both hold, 1 otherwise
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const E2E_DIR = "apps/hospitality/e2e";

/**
 * Specs whose existence `e2e/workflow-coverage.test.ts` asserts. Kept in step
 * with its `AUTO_DISCOVERED_SPECS`; that file's comment points here.
 */
export const AUTO_DISCOVERED_SPECS = ["offline-shell.spec.ts", "locale-sweep.spec.ts"];

/** Verbatim from `apps/hospitality/src/no-utc-today.test.ts`'s `UTC_TODAY`. */
const UTC_TODAY = [
  [/toDateString\(\s*new Date\(\s*\)\s*\)/, "toDateString(new Date())"],
  [/toDateString\(\s*new Date\(\s*Date\.now\(/, "toDateString(new Date(Date.now()…))"],
  [/toDateString\(\s*Date\.now\(/, "toDateString(Date.now()…)"],
  [
    /new Date\(\s*(Date\.now\(\)[^)]*)?\)\.toISOString\(\)\.(slice|substring)\(\s*0\s*,\s*10\s*\)/,
    "new Date().toISOString().slice(0, 10)",
  ],
  [
    /new Date\(\s*\)\.toISOString\(\)\.split\(\s*["']T["']\s*\)/,
    'new Date().toISOString().split("T")',
  ],
  [/new Date\(\s*\)\.toISOString\(\)\.replace\(\s*\/T/, "new Date().toISOString().replace(/T…/)"],
];

/**
 * Every E2E source file: `.ts` that is not a `.test.ts`, recursively, skipping
 * Playwright's gitignored `.auth` storage-state directory. Same predicate as
 * the `e2eFiles()` helper this replaces.
 *
 * @param {string} dir absolute directory to walk
 * @returns {string[]} absolute file paths
 */
export function e2eSourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === ".auth" ? [] : e2eSourceFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

/**
 * @param {string} root repo root
 * @returns {{findings: {file: string, label: string}[]}}
 */
export function findHospitalityE2eFindings(root = DEFAULT_ROOT) {
  const dir = join(root, E2E_DIR);
  const findings = [];

  const present = new Set(readdirSync(dir).filter((f) => f.endsWith(".spec.ts")));
  for (const spec of AUTO_DISCOVERED_SPECS) {
    if (!present.has(spec)) {
      findings.push({
        file: `${E2E_DIR}/${spec}`,
        label: "is named by e2e/workflow-coverage.test.ts but no longer exists",
      });
    }
  }

  for (const file of e2eSourceFiles(dir)) {
    const text = readFileSync(file, "utf8");
    for (const [pattern, label] of UTC_TODAY) {
      if (pattern.test(text)) {
        findings.push({ file: relative(root, file), label: `re-dates fixtures with ${label}` });
      }
    }
  }

  return { findings };
}

/**
 * @param {{file: string, label: string}} finding
 * @returns {string}
 */
export function formatFinding(finding) {
  return `${finding.file} ${finding.label}`;
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-hospitality-e2e-specs.mjs");

if (isMain) {
  const { findings } = findHospitalityE2eFindings();

  const exitCode = runCheck({
    name: "hospitality e2e specs",
    findings,
    formatFinding,
    passMessage:
      "PASS: No UTC 'today' in hospitality's E2E sources, and every auto-discovered spec exists.",
    failMessage:
      "FAIL: A hospitality E2E source takes today's date from the UTC day, or an\n" +
      "auto-discovered spec has gone missing. Use e2e/local-day.ts's localDay() for\n" +
      "'today'; a spec named by e2e/workflow-coverage.test.ts must keep existing.",
  });
  process.exit(exitCode);
}
