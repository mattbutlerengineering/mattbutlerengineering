// A stand-in `gh` for the tests that run `ci.yml`'s `Check for code changes`
// step: a push may skip the rialto suite only on top of a green `CI Gate`,
// which the step reads through `gh api`.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const REPOSITORY = "owner/repo";

export const gateRun = (conclusion, status = "completed") => ({
  name: "CI Gate",
  status,
  conclusion,
});

/** Every state of the before-SHA's gate that must not allow a skip. */
export const UNPROVEN_GATES = [
  ["the previous commit was red", { checkRuns: [gateRun("failure")] }],
  ["the previous run was cancelled", { checkRuns: [gateRun("cancelled")] }],
  ["the previous gate was skipped", { checkRuns: [gateRun("skipped")] }],
  ["the previous gate is still running", { checkRuns: [gateRun(null, "in_progress")] }],
  ["one of two gate runs failed", { checkRuns: [gateRun("success"), gateRun("failure")] }],
  ["the previous commit has no CI Gate", { checkRuns: [] }],
  ["the lookup errors", { apiError: true }],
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
      'while [ "$#" -gt 0 ] && [ "$1" != "--jq" ]; do shift; done',
      'printf "%s" "$GH_FIXTURE" | jq -r "$2"',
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
 * @param {{ checkRuns?: object[], apiError?: boolean }} gate
 */
export function stubGate(sandbox, { checkRuns = [gateRun("success")], apiError = false } = {}) {
  const callsPath = join(sandbox, "gh-calls");
  writeFileSync(callsPath, "");
  return {
    env: {
      PATH: `${STUB_DIR}:${process.env.PATH}`,
      GITHUB_REPOSITORY: REPOSITORY,
      GH_CALLS: callsPath,
      GH_FIXTURE: apiError ? "api-error" : JSON.stringify({ check_runs: checkRuns }),
    },
    calls: () => readFileSync(callsPath, "utf8").split("\n").filter(Boolean),
  };
}
