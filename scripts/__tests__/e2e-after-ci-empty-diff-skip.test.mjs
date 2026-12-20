import { describe, it, expect } from "vitest";
import { getJob, jobRunText, loadWorkflow } from "../lib/workflow.mjs";
import { E2E_SUITE_FILTERS, suitesForPaths } from "../e2e-changed-suites.mjs";
import { describeResult, mapResultToState } from "../e2e-commit-status.mjs";

/**
 * 52% of `e2e.yml` runs started a runner only to discover the diff touches no
 * app: 13 of 25 sampled dispatches over 2026-12-18/19 ran `Detect changed
 * apps` and nothing else, at GitHub's 1-minute job minimum each (#10009).
 *
 * The dispatcher now makes that call itself, from the compare API, and
 * publishes the three `skipped` statuses instead of dispatching. Two things
 * must stay true for that to be safe, and both are pinned here:
 *
 *  - the dispatcher still NEVER fetches PR code (pinned in
 *    `e2e-after-ci.test.mjs`): the check reads the compare API, so the path
 *    list it matches against is a COPY of `E2E_SUITE_FILTERS` and drifts
 *    unless a test holds the two together;
 *  - the check may only ever skip a dispatch `e2e.yml` would have no-opped.
 *    It matches the suite trees ALONE, not `E2E_IRRELEVANT_PATTERNS`, so it
 *    is a strict subset of the full matcher: it under-skips (one run of the
 *    25 sampled) and can never skip a suite that was needed.
 */
const DISPATCHER = loadWorkflow("e2e-after-ci.yml");
const dispatch = getJob(DISPATCHER, "dispatch");
const run = jobRunText(dispatch);

/** The `SUITE_PATHS=` shell assignment, split back into entries. */
function inlineSuitePaths() {
  const match = run.match(/SUITE_PATHS="([^"]*)"/);
  if (!match) return null;
  return match[1].split(/\s+/).filter(Boolean).sort();
}

const unionOfSuiteFilters = [...new Set(Object.values(E2E_SUITE_FILTERS).flat())].sort();

describe("e2e-after-ci.yml skips a dispatch whose diff touches no suite", () => {
  it("reads the three-dot comparison from the API, with no checkout and no git", () => {
    expect(run).toMatch(/gh api .*compare\/main\.\.\./);
    expect(run).not.toMatch(/git (checkout|clone|fetch)|pnpm|npm |npx/);
  });

  it("matches against every path in E2E_SUITE_FILTERS and nothing else", () => {
    expect(inlineSuitePaths()).toEqual(unionOfSuiteFilters);
  });

  it("publishes the same skipped status e2e.yml would have published", () => {
    // One status per suite, from one loop over all three.
    expect(run).toContain("for suite in Hospitality Marketing Gen");
    expect(run).toContain('context="$suite E2E"');
    expect(run).toContain(`state=${mapResultToState("skipped")}`);
    // The description the helper builds, with the suite name left as the shell
    // loop variable: a wording change in `e2e-commit-status.mjs` fails here.
    const [, tail] = describeResult("Hospitality", "skipped").split("Hospitality");
    expect(run).toContain(`$suite${tail}`);
  });

  it("grants the status write the skip path needs", () => {
    expect(dispatch.permissions?.statuses).toBe("write");
  });

  it("dispatches when the comparison cannot be read or is truncated", () => {
    // Fail OPEN: an unreadable or capped compare must run E2E, never skip it.
    expect(run).toMatch(/COMPARE_OK=0/);
    expect(run).toMatch(/\b300\b/);
  });

  it("reads one path per line, so a path holding a space stays one path", () => {
    // A `for path in $CHANGED` word split would halve such a path and match
    // neither half, skipping a dispatch that was needed.
    expect(run).toContain("while IFS= read -r path");
    expect(run).not.toMatch(/for path in \$CHANGED/);
  });

  it("only ever skips what the full matcher also skips", () => {
    // Every entry the inline list matches is an entry the full matcher reads,
    // so a diff the inline list calls irrelevant selects no suite either.
    for (const entry of unionOfSuiteFilters) {
      const path = entry.endsWith("/") ? `${entry}src/probe.ts` : entry;
      const suites = suitesForPaths([path]);
      expect(Object.values(suites).some(Boolean), `${path} selects a suite`).toBe(true);
    }
  });
});
