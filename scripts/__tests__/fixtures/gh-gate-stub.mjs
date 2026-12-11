// A stand-in `gh` for the tests that run `ci.yml`'s `Check for code changes`
// step: a push may skip the rialto suite only when the before-SHA's own
// `Storybook browser tests (rialto)` run is not red, which the step reads
// through `gh api`. A `skipped` verdict needs a second read of that SHA's
// `Prepare` run, so the stub answers per check name.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const REPOSITORY = "owner/repo";

export const SUITE_CHECK_NAME = "Storybook browser tests (rialto)";
export const PREPARE_CHECK_NAME = "Prepare";

export const gateRun = (conclusion, status = "completed") => ({
  name: SUITE_CHECK_NAME,
  status,
  conclusion,
});

export const prepareRun = (conclusion, status = "completed") => ({
  name: PREPARE_CHECK_NAME,
  status,
  conclusion,
});

/** Every state of the before-SHA's suite run that must not allow a skip. */
export const UNPROVEN_GATES = [
  ["the previous suite run was red", { checkRuns: [gateRun("failure")] }],
  ["the previous suite run was cancelled", { checkRuns: [gateRun("cancelled")] }],
  ["the previous suite run timed out", { checkRuns: [gateRun("timed_out")] }],
  ["the previous suite run is still running", { checkRuns: [gateRun(null, "in_progress")] }],
  ["one of two suite runs failed", { checkRuns: [gateRun("success"), gateRun("failure")] }],
  ["the previous commit has no suite run at all", { checkRuns: [] }],
  ["the lookup errors", { apiError: true }],
];

/**
 * The two states that prove nothing red is being painted over, so a skip is
 * safe. `skipped` is one of them: that commit did not change the suite's
 * inputs either, and its own before-SHA was checked the same way, so a chain
 * of skips is anchored at a commit that really ran the suite green.
 */
export const PROVEN_GATES = [
  ["the previous suite run was green", { checkRuns: [gateRun("success")] }],
  ["the previous suite run was itself skipped", { checkRuns: [gateRun("skipped")] }],
];

/**
 * A `skipped` suite run is the filter's own verdict only when `Prepare`
 * completed: `storybook-tests` is `needs: [prepare]`, so a `Prepare` that
 * failed, was cancelled or was itself skipped also leaves the suite
 * `skipped`, and that skip proves nothing about the tree. Every state below
 * must therefore run the suite.
 */
export const UNANCHORED_SKIPS = [
  [
    "the previous Prepare failed",
    { checkRuns: [gateRun("skipped")], prepareRuns: [prepareRun("failure")] },
  ],
  [
    "the previous Prepare was cancelled",
    { checkRuns: [gateRun("skipped")], prepareRuns: [prepareRun("cancelled")] },
  ],
  [
    "the previous Prepare was itself skipped",
    { checkRuns: [gateRun("skipped")], prepareRuns: [prepareRun("skipped")] },
  ],
  [
    "the previous Prepare is still running",
    { checkRuns: [gateRun("skipped")], prepareRuns: [prepareRun(null, "in_progress")] },
  ],
  ["the previous commit has no Prepare run", { checkRuns: [gateRun("skipped")], prepareRuns: [] }],
];

// The stub feeds the fixture through the step's own `--jq` expression, so that
// expression is under test too.
function writeStub() {
  const binDir = mkdtempSync(join(tmpdir(), "ci-gate-gh-"));
  writeFileSync(
    join(binDir, "gh"),
    [
      "#!/usr/bin/env bash",
      'printf "%s\\n" "$*" >> "$GH_CALLS"',
      'if [ "$GH_FIXTURE" = "api-error" ]; then echo \'{"message":"Forbidden"}\'; exit 1; fi',
      'FIXTURE="$GH_FIXTURE"',
      'case "$*" in *"check_name=Prepare"*) FIXTURE="$GH_FIXTURE_PREPARE" ;; esac',
      'while [ "$#" -gt 0 ] && [ "$1" != "--jq" ]; do shift; done',
      'printf "%s" "$FIXTURE" | jq -r "$2"',
      "",
    ].join("\n"),
    { mode: 0o755 }
  );
  return binDir;
}

// Written once per test file: macOS stalls on the first exec of every new script.
const STUB_DIR = writeStub();

/**
 * Environment that routes the step's `gh` calls to the stub.
 *
 * @param {string} sandbox directory that receives the call log
 * @param {{ checkRuns?: object[], prepareRuns?: object[], apiError?: boolean }} gate
 */
export function stubGate(
  sandbox,
  { checkRuns = [gateRun("success")], prepareRuns = [prepareRun("success")], apiError = false } = {}
) {
  const callsPath = join(sandbox, "gh-calls");
  writeFileSync(callsPath, "");
  return {
    env: {
      PATH: `${STUB_DIR}:${process.env.PATH}`,
      GITHUB_REPOSITORY: REPOSITORY,
      GH_CALLS: callsPath,
      GH_FIXTURE: apiError ? "api-error" : JSON.stringify({ check_runs: checkRuns }),
      GH_FIXTURE_PREPARE: apiError ? "api-error" : JSON.stringify({ check_runs: prepareRuns }),
    },
    calls: () => readFileSync(callsPath, "utf8").split("\n").filter(Boolean),
  };
}
