#!/usr/bin/env node

/**
 * ci-dispatch-needed.mjs - does this automation PR still need a ci.yml
 * dispatch? (#10009)
 *
 * Every workflow that opens a pull request must also run
 * `gh workflow run ci.yml --ref <branch>`; `check-ci-dispatch.mjs` enforces
 * it. The reason is GitHub's anti-recursion rule: a PR opened with the job's
 * GITHUB_TOKEN fires no `pull_request` event, so the required `CI Gate` never
 * reports and the PR sits BLOCKED forever (#3538).
 *
 * Those workflows now open their PR with `AUTOMATION_PAT || GITHUB_TOKEN`, and
 * AUTOMATION_PAT is configured (docs/SECRETS.md). A PAT-authored PR is a real
 * identity, so its `pull_request` run DOES fire — and the unconditional
 * dispatch then starts a second, full ci.yml run on the same SHA. Measured
 * 2026-12-09 over the 800 newest ci.yml runs (3.32 d): 36 of the 42 dispatched
 * runs had a `pull_request` sibling on the same SHA, billing 752 runner
 * minutes (226/day) for work already being done.
 *
 * The dispatch cannot simply be dropped: the same window holds one
 * automation SHA whose ONLY ci.yml run was the dispatched one, so a blanket
 * "the PAT is set, skip it" rule would leave that PR with no CI Gate. This
 * decides per SHA instead, and fails SAFE in every unclear case — no runs
 * yet, a cancelled run, an API error, a timeout — by dispatching, exactly as
 * before.
 *
 * Usage (exit 42 = a pull_request run already covers it; the workflows
 * dispatch on every other code):
 *   node scripts/ci-dispatch-needed.mjs --sha <head sha> [--repo owner/name]
 *     [--timeout-seconds 90] [--interval-seconds 10]
 */

import { execFileSync } from "node:child_process";

/**
 * The one exit code that suppresses a dispatch. Node never emits it by itself,
 * whereas it exits 1 for a throw, a missing module or a syntax error. The
 * workflows compare against this number.
 */
export const COVERED_EXIT_CODE = 42;

/**
 * A `pull_request` run that is RUNNING JOBS reports a `CI Gate`, so it makes a
 * dispatch redundant — whether it is still going or has already failed. Three
 * shapes report no gate and so do not count:
 *
 * - `cancelled`: the run stopped before the gate.
 * - zero jobs: almost every push to `changeset-release/main` spawns bot-origin
 *   `pull_request` runs that conclude `failure` with `jobs.total_count == 0`
 *   (.claude/rules/gotchas-ci-merge.md; 7 of 7 measured 2026-12-09). Nothing
 *   ran, so nothing reported.
 * - an unknown job count: never guess in the direction that can block a PR.
 *
 * @param {{ event?: string, conclusion?: string | null, jobCount?: number }[]} runs
 *   ci.yml runs on one head SHA, each with its job count resolved
 * @returns {boolean} true when a dispatch is still needed
 */
export function needsCiDispatch(runs) {
  if (!Array.isArray(runs)) return true;
  return !runs.some(
    (run) =>
      run?.event === "pull_request" &&
      run?.conclusion !== "cancelled" &&
      typeof run?.jobCount === "number" &&
      run.jobCount > 0
  );
}

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

function gh(path) {
  const stdout = execFileSync("gh", ["api", path], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(stdout);
}

/**
 * Reads ci.yml's runs for one SHA, resolving each `pull_request` run's job
 * count (the runs endpoint does not carry it). Returns null when a call fails,
 * which the caller treats as "dispatch".
 */
function fetchRuns(repo, sha) {
  try {
    const runs = gh(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`);
    return (runs.workflow_runs ?? []).map((run) =>
      run.event === "pull_request"
        ? {
            ...run,
            jobCount: gh(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=1`).total_count,
          }
        : run
    );
  } catch {
    return null;
  }
}

const isMain = process.argv[1] && process.argv[1].endsWith("ci-dispatch-needed.mjs");

if (isMain) {
  const sha = arg("sha", "");
  const repo = arg("repo", process.env.GITHUB_REPOSITORY ?? "");
  const timeoutMs = Number(arg("timeout-seconds", "90")) * 1000;
  const intervalMs = Number(arg("interval-seconds", "10")) * 1000;

  if (!sha || !repo) {
    console.error("No --sha/--repo to check; dispatching CI.");
    process.exit(0);
  }

  // The dispatch step runs within seconds of the PR being created, so the
  // `pull_request` run may not be listed yet — poll rather than read once.
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const runs = fetchRuns(repo, sha);
    if (runs === null) {
      console.error(`Could not read ci.yml runs for ${sha}; dispatching CI.`);
      process.exit(0);
    }
    if (!needsCiDispatch(runs)) {
      console.error(`A pull_request ci.yml run already covers ${sha}; not dispatching.`);
      process.exit(COVERED_EXIT_CODE);
    }
    if (Date.now() + intervalMs >= deadline) break;
    execFileSync("sleep", [String(intervalMs / 1000)], { stdio: "ignore" });
  }

  console.error(`No pull_request ci.yml run for ${sha} within the wait; dispatching CI.`);
  process.exit(0);
}
