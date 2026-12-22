#!/usr/bin/env node

/**
 * tier-dispatch-needed.mjs - does this automation PR still need a
 * tier-classifier.yml dispatch?
 *
 * Every workflow that opens a pull request dispatches `tier-classifier.yml` as
 * a fallback for GitHub's anti-recursion rule (`GITHUB_TOKEN`-authored PRs fire
 * no `pull_request_target` event, leaving no `tier:*` label so auto-merge and
 * reviewed-merge fail closed; #4070).
 *
 * Those workflows now open their PR with `AUTOMATION_PAT || GITHUB_TOKEN`. A
 * PAT-authored PR fires its own `pull_request_target` run, so an unconditional
 * `workflow_dispatch` duplicates the run and posts a second classification
 * comment. This script decides per PR and fails SAFE in every unclear case —
 * no runs yet, a failed/cancelled/action_required/zero-job run, an API error,
 * or a timeout — by exiting 0 so the workflow dispatches, just as before.
 *
 * Usage (exit 42 = already covered; the workflows dispatch on every other code):
 *   node scripts/tier-dispatch-needed.mjs --pr <number> [--repo owner/name]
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
 * True when any label (string or GitHub REST label object) carries the `tier:`
 * prefix applied by tier-classifier.yml.
 *
 * @param {Array<string | { name?: string }> | undefined} labels
 * @returns {boolean}
 */
export function hasTierLabel(labels) {
  if (!Array.isArray(labels)) return false;
  return labels.some((label) => {
    const name = typeof label === "string" ? label : label?.name;
    return typeof name === "string" && name.startsWith("tier:");
  });
}

/**
 * A healthy `pull_request_target` run running jobs (or already succeeded) will
 * label the PR, so a fallback dispatch is redundant. Unlike ci-dispatch-needed,
 * a `failure`, `cancelled`, `timed_out`, `startup_failure`, or `action_required`
 * run does NOT apply a `tier:*` label and must never suppress the dispatch.
 *
 * @param {{ event?: string, status?: string, conclusion?: string | null, jobCount?: number }[]} runs
 *   tier-classifier.yml runs on the PR's head SHA, each with its job count resolved
 * @returns {boolean} true when a dispatch is still needed
 */
export function needsTierDispatch(runs) {
  if (!Array.isArray(runs)) return true;
  return !runs.some(
    (run) =>
      run?.event === "pull_request_target" &&
      String(run?.status ?? "").toLowerCase() !== "action_required" &&
      (run?.conclusion === null ||
        run?.conclusion === undefined ||
        run?.conclusion === "success") &&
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

function fetchPull(repo, pr) {
  try {
    return gh(`repos/${repo}/pulls/${pr}`);
  } catch {
    return null;
  }
}

/**
 * Reads tier-classifier.yml runs for one head SHA, resolving each
 * `pull_request_target` run's job count (the runs endpoint does not carry it).
 * Returns null when a call fails, which the caller treats as "dispatch".
 */
function fetchRuns(repo, sha) {
  try {
    const runs = gh(
      `repos/${repo}/actions/workflows/tier-classifier.yml/runs?head_sha=${sha}&per_page=100`
    );
    return (runs.workflow_runs ?? []).map((run) =>
      run.event === "pull_request_target"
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

const isMain = process.argv[1] && process.argv[1].endsWith("tier-dispatch-needed.mjs");

if (isMain) {
  const pr = arg("pr", "");
  const repo = arg("repo", process.env.GITHUB_REPOSITORY ?? "");
  const timeoutMs = Number(arg("timeout-seconds", "90")) * 1000;
  const intervalMs = Number(arg("interval-seconds", "10")) * 1000;

  if (!pr || !repo) {
    console.error("No --pr/--repo to check; dispatching tier-classifier.");
    process.exit(0);
  }

  // The dispatch step runs within seconds of the PR being created, so the
  // `pull_request_target` run may not be listed yet — poll rather than read once.
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const pull = fetchPull(repo, pr);
    if (pull === null) {
      console.error(`Could not read PR #${pr}; dispatching tier-classifier.`);
      process.exit(0);
    }
    if (hasTierLabel(pull.labels)) {
      console.error(`PR #${pr} already carries a tier:* label; not dispatching.`);
      process.exit(COVERED_EXIT_CODE);
    }
    const sha = pull?.head?.sha;
    if (!sha) {
      console.error(`PR #${pr} has no head SHA; dispatching tier-classifier.`);
      process.exit(0);
    }
    const runs = fetchRuns(repo, sha);
    if (runs === null) {
      console.error(`Could not read tier-classifier.yml runs for ${sha}; dispatching.`);
      process.exit(0);
    }
    if (!needsTierDispatch(runs)) {
      console.error(
        `A pull_request_target tier-classifier.yml run already covers PR #${pr} (${sha}); not dispatching.`
      );
      process.exit(COVERED_EXIT_CODE);
    }
    if (Date.now() + intervalMs >= deadline) break;
    execFileSync("sleep", [String(intervalMs / 1000)], { stdio: "ignore" });
  }

  console.error(
    `No healthy pull_request_target tier-classifier.yml run for PR #${pr} within the wait; dispatching.`
  );
  process.exit(0);
}
