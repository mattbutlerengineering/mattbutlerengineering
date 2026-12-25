#!/usr/bin/env node

/**
 * ci-gate-status.mjs — classify a PR's `CI Gate` state from its
 * `statusCheckRollup`, cross-referenced against the head SHA's raw
 * check-runs (#3969, #4023).
 *
 * A worker PR can open with ZERO `pull_request` workflow runs (a transient
 * GitHub event-delivery failure — ruled out as the GITHUB_TOKEN
 * anti-recursion trap, a paths filter, concurrency cancellation, and the
 * action_required approval park; see #3969 for the full elimination).
 * `CI Gate` is the sole required check on `main`, so a PR that never gets a
 * run for it sits `BLOCKED` forever with nothing red — no failing check, no
 * pending check, just an absent one.
 *
 * That is the trap this module closes: a naive "any failures? any pending?"
 * read of the rollup reports `fail=0 pend=0` for a no-CI PR, which is
 * indistinguishable from a genuinely green one unless the caller separately
 * asserts that a check named "CI Gate" exists at all. `classifyCiGateStatus`
 * makes that a fourth, explicit state (`gate-missing`) that can never be
 * conflated with `green`.
 *
 * #4023: `statusCheckRollup` omits check runs produced by `workflow_dispatch`
 * — the SKILL.md `gate-missing` recovery is exactly `gh workflow run ci.yml
 * --ref <branch>`, so the recovery's own output is invisible to the rollup,
 * and re-polling loops `gate-missing` forever. The obvious-looking fix —
 * fall back to the head-SHA check-runs API and report `green` when it has a
 * successful `CI Gate` — was tested and REJECTED: on PR #4011,
 * `gh pr merge --auto` was accepted with a dispatch-produced `CI Gate:
 * success` on the head SHA, and the PR sat `mergeStateStatus=BLOCKED` for 6+
 * minutes and never merged. GitHub's own merge evaluation reads the rollup,
 * not the check-runs API, so a dispatch-only "success" satisfies nothing.
 * Reporting `green` there would silently green-light a PR GitHub will never
 * merge — worse than the loop it would "fix". Instead, `gate-unattributed`
 * is a third, distinct state: CI genuinely ran (so `gate-missing`'s
 * re-dispatch recovery is pointless — another run is just as invisible to
 * the rollup) but the PR is still not mergeable and still needs a human (or
 * `ci.yml` publishing a commit *status*, tracked separately, out of scope
 * here). See the `ci-status` hook in `.claude/implement-queue.md` (the plugin implement-queue skill's Phase 2
 * gate, step 1) for how the orchestrator consumes all
 * three non-green states.
 *
 * #4028: the `anyRunning` guard below (which exists so `CI Gate`'s normal
 * "reports last" absence isn't misread as `gate-missing`, see #3991) also
 * has the side effect of masking `gate-unattributed`: a dispatch-produced,
 * already-successful `CI Gate` alongside ANY other rollup entry that never
 * completes reports `pending` forever, not `gate-unattributed` — no
 * re-dispatch, no human-escalation signal, a silent stall. That self-heals
 * for a genuinely in-flight check (it eventually completes), but not for
 * one permanently parked awaiting external approval (#3684's failure mode).
 * The obvious-looking fix — check for `CI Gate` before checking `anyRunning`
 * — was tested and REJECTED: measured live on PR #4027 while its own CI was
 * healthily in flight (`gh pr checks 4027` showed 30 checks and zero named
 * "CI Gate" — it's the last, dependent job, so for most of a normal run the
 * rollup legitimately has no gate entry yet). Reordering would classify
 * every PR that had ever been dispatched once as `gate-unattributed` for
 * the whole duration of every subsequent healthy run — a false escalation
 * on the happy path, worse than the rare permanent stall it fixes. Instead,
 * `anyRunning` excludes only rollup entries that are structurally incapable
 * of self-resolving: verified via introspection of GitHub's live GraphQL
 * schema (2026-08-09) that `CheckStatusState` (the `.status` field) has no
 * "ACTION_REQUIRED" member at all — that value exists solely on
 * `CheckConclusionState` (`.conclusion`), which GitHub only ever populates
 * once `status` is already `"COMPLETED"`, so a completed-but-action-required
 * check was never the masking culprit (`status !== "COMPLETED"` already
 * excludes it). The rollup-visible state for "blocked on an external
 * approval, will not self-resolve" — e.g. an environment protection rule —
 * is `status: "WAITING"` ("the check suite or run is in waiting state" per
 * GitHub's own schema docs), unlike `IN_PROGRESS`/`QUEUED`/`REQUESTED`,
 * which actively progress toward `COMPLETED` on their own. No clock, no new
 * inputs — see `PARKED_CHECK_STATUSES` below.
 *
 * Pure and network-free: takes an already-fetched `statusCheckRollup` array
 * (from `gh pr view --json statusCheckRollup`) and an already-fetched
 * head-SHA check-runs array (from `gh api repos/{owner}/{repo}/commits/
 * {sha}/check-runs`) and never shells out itself, so it's unit-testable
 * without mocking `gh`. The CLI below is a thin caller that fetches both and
 * prints the classification as JSON.
 *
 * Usage:
 *   node scripts/ci-gate-status.mjs check --pr <N>
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The sole required status check on `main` (green-main policy). */
export const CI_GATE_CHECK_NAME = "CI Gate";

/**
 * `CheckStatusState` (GraphQL) values that represent a rollup entry parked
 * on an external human action rather than actively progressing toward
 * `COMPLETED` (#4028). Currently just `WAITING` — see module docstring for
 * why `ACTION_REQUIRED` isn't listed here (it's a `conclusion`, requires
 * `status === "COMPLETED"`, and is therefore already excluded below without
 * needing this set at all).
 */
const PARKED_CHECK_STATUSES = new Set(["WAITING"]);

/**
 * `StatusState` (GraphQL) values that mean a commit status has not settled
 * yet. A StatusContext carries `state` and NOTHING else describing progress
 * — no `status`, no `conclusion` — so these are the only two values that
 * must read as "still pending". Everything else (SUCCESS/FAILURE/ERROR, or
 * any value GitHub adds later) is settled, and only SUCCESS is green.
 */
const UNSETTLED_STATUS_STATES = new Set(["PENDING", "EXPECTED"]);

/** True for a commit-status rollup entry, false for a check run. */
function isStatusContext(entry) {
  return (
    entry.__typename === "StatusContext" ||
    (entry.status === undefined && typeof entry.state === "string")
  );
}

/**
 * Normalize a `statusCheckRollup` entry to a shape-agnostic outcome.
 *
 * The rollup mixes two GraphQL types with DISJOINT completion vocabularies:
 *
 *   CheckRun       `.name`    + `.status` (CheckStatusState)
 *                             + `.conclusion` (CheckConclusionState)
 *   StatusContext  `.context` + `.state`  (StatusState)  ← no status/conclusion
 *
 * #3987 taught the finder to match a StatusContext by `.context`, but the
 * completion logic still spoke only CheckRun. A real commit status therefore
 * hit `gate.status !== "COMPLETED"` (undefined !== "COMPLETED") and reported
 * `pending` — forever, since a settled commit status never grows a `status`
 * field. That silently defeated #4025, whose entire purpose was to publish
 * `CI Gate` as a commit status so it would count toward branch protection on
 * automation PRs the `pull_request` event never fires for. Measured live on
 * PR #4076: head SHA carried `CI Gate` commit status `SUCCESS`, the rollup
 * showed it, and the classifier said `pending` — so Phase 2's "keep polling,
 * do not enqueue" rule stalled the PR indefinitely with nothing red.
 *
 * Fails toward `failed`, never toward `green`: an unrecognized state is
 * settled-but-not-success, so a value this code has never seen can never
 * green-light a merge.
 *
 * @param {{__typename?: string, status?: string, state?: string, conclusion?: string|null}} gate
 * @returns {{ settled: boolean, success: boolean, detail: string }}
 */
function describeGateOutcome(gate) {
  if (isStatusContext(gate)) {
    const state = typeof gate.state === "string" ? gate.state.toUpperCase() : undefined;
    if (state === undefined || UNSETTLED_STATUS_STATES.has(state)) {
      return { settled: false, success: false, detail: state ?? "pending" };
    }
    return { settled: true, success: state === "SUCCESS", detail: state };
  }

  if (gate.status !== "COMPLETED") {
    return { settled: false, success: false, detail: gate.status ?? "pending" };
  }
  return {
    settled: true,
    success: gate.conclusion === "SUCCESS",
    detail: gate.conclusion ?? "unknown",
  };
}

/**
 * Resolve the winning check-run among possibly-duplicate same-named entries
 * (a PR can accumulate one `CI Gate` check-run per `workflow_dispatch`).
 * Most recent by `completed_at` (falling back to `started_at`) wins,
 * regardless of array order or conclusion — so a later failure is never
 * masked by an earlier success, and vice versa. ISO 8601 timestamps sort
 * correctly as plain strings, so no Date parsing is needed.
 *
 * @param {Array<{name?: string, completed_at?: string|null, started_at?: string|null}>} checkRuns
 * @param {string} name
 * @returns {object|null}
 */
function resolveLatestCheckRun(checkRuns, name) {
  const matches = checkRuns.filter((run) => run?.name === name);
  if (matches.length === 0) return null;

  return matches.reduce((latest, run) => {
    const latestTime = latest.completed_at ?? latest.started_at ?? "";
    const runTime = run.completed_at ?? run.started_at ?? "";
    return runTime > latestTime ? run : latest;
  });
}

/** ISO 8601 time of a rollup entry, or `null` when it carries none. */
function gateTime(gate) {
  return gate.completedAt || gate.startedAt || null;
}

/**
 * Reduce every `CI Gate` entry on a head to one outcome (#13826). A PR opened
 * as a draft keeps its failed draft-guard run beside the later passing one, so
 * array order says nothing. Fail-closed:
 *
 * - any unfinished entry wins (pending);
 * - a failure is superseded only by a strictly newer success of the SAME shape,
 *   since GitHub requires both the latest check run and the latest commit
 *   status of a required name to pass;
 * - a failure or success without a timestamp can never supersede or be
 *   superseded.
 *
 * @param {object[]} gates non-empty
 * @returns {{ settled: boolean, success: boolean, detail: string }}
 */
function resolveGateOutcome(gates) {
  const entries = gates.map((gate) => ({
    outcome: describeGateOutcome(gate),
    isStatus: isStatusContext(gate),
    time: gateTime(gate),
  }));

  const unsettled = entries.find(({ outcome }) => !outcome.settled);
  if (unsettled) return unsettled.outcome;

  const isSuperseded = (failure) =>
    failure.time !== null &&
    entries.some(
      (other) =>
        other.outcome.success &&
        other.isStatus === failure.isStatus &&
        other.time !== null &&
        other.time > failure.time
    );
  const standing = entries.find((entry) => !entry.outcome.success && !isSuperseded(entry));

  // With no standing failure at least one success exists: the newest entry of a
  // shape cannot be a superseded failure.
  return (standing ?? entries.find(({ outcome }) => outcome.success)).outcome;
}

/**
 * Pure classifier: given a PR's `statusCheckRollup` array and (optionally)
 * its head SHA's raw check-runs array, decide whether its `CI Gate` check
 * is green, failed, pending, missing entirely, or present-but-unattributed.
 *
 * `gate-missing` and `gate-unattributed` are both distinct from `green` —
 * the caller (Phase 2's worker→train boundary) must never enqueue a PR in
 * either state. `gate-missing` recovers via re-dispatch; `gate-unattributed`
 * does not (see module docstring) and needs a human. Never throws: an
 * unexpected input shape (missing/non-array rollup or check-runs) degrades
 * toward `gate-missing` rather than propagating an error, since "I can't
 * find a mergeable CI Gate" is the safe conclusion either way.
 *
 * @param {Array<{name?: string, context?: string, status?: string, conclusion?: string|null}>} [statusCheckRollup]
 * @param {Array<{name?: string, status?: string, conclusion?: string|null, started_at?: string|null, completed_at?: string|null}>} [headShaCheckRuns]
 * @param {{ checkRunsFetchFailed?: boolean }} [options] `checkRunsFetchFailed` means the
 *   head-SHA check-runs could not be fetched, so their absence is not evidence of anything
 * @returns {{ state: "green"|"failed"|"pending"|"gate-missing"|"gate-unattributed"|"unknown", reason: string }}
 */
export function classifyCiGateStatus(statusCheckRollup, headShaCheckRuns, options = {}) {
  const rollup = Array.isArray(statusCheckRollup) ? statusCheckRollup : [];
  const checkRuns = Array.isArray(headShaCheckRuns) ? headShaCheckRuns : [];
  // `statusCheckRollup` mixes two GraphQL shapes — CheckRun (`.name`) and
  // StatusContext (`.context`) — so match either (#3987 review follow-up).
  const gates = rollup.filter((check) => (check?.name ?? check?.context) === CI_GATE_CHECK_NAME);

  if (gates.length === 0) {
    // CI Gate aggregates every other job and reports last, so its absence
    // is the expected state for the first several minutes of every PR's
    // CI run — not just the #3968 "CI never ran" failure mode. Only
    // conclude "never ran" when nothing else on the SHA is still running.
    // #4028: a check parked in PARKED_CHECK_STATUSES (e.g. WAITING on an
    // external approval) is excluded — it isn't progressing toward
    // COMPLETED on its own, so it must not mask a dispatch-produced CI Gate
    // below as merely "pending".
    const anyRunning = rollup.some(
      (check) =>
        check?.status && check.status !== "COMPLETED" && !PARKED_CHECK_STATUSES.has(check.status)
    );
    if (anyRunning) {
      return {
        state: "pending",
        reason: "CI is running but CI Gate has not reported yet",
      };
    }

    // #4023: the rollup has no CI Gate, but a workflow_dispatch run may
    // have produced one that the rollup structurally can't see. That run
    // is real, but GitHub's merge evaluation ignores it exactly as this
    // rollup does — so it must not classify as green, and re-dispatching
    // again cannot help either (the new run is equally invisible).
    const dispatched = resolveLatestCheckRun(checkRuns, CI_GATE_CHECK_NAME);
    if (dispatched) {
      const outcome =
        dispatched.conclusion === "success"
          ? "succeeded"
          : `concluded ${dispatched.conclusion ?? "unknown"}`;
      return {
        state: "gate-unattributed",
        reason:
          `"${CI_GATE_CHECK_NAME}" ${outcome} on a workflow_dispatch run visible only in the ` +
          `head-SHA check-runs API — it is absent from statusCheckRollup, the source GitHub's ` +
          `merge evaluation reads, so this PR is NOT mergeable (confirmed on #4011: gh pr merge ` +
          `--auto sat BLOCKED). Do not enqueue. Re-dispatching will not help — the new run is ` +
          `just as invisible to the rollup. Needs a human or a ci.yml commit-status fix (#4023).`,
      };
    }

    // #6290: with the check-runs fetch failed we cannot tell gate-missing
    // (act: re-dispatch) from gate-unattributed (abstain), so abstain too.
    if (options.checkRunsFetchFailed) {
      return {
        state: "unknown",
        reason:
          `"${CI_GATE_CHECK_NAME}" is absent from the rollup and the head-SHA check-runs fetch ` +
          `failed, so gate-missing and gate-unattributed cannot be told apart. Do not enqueue ` +
          `and do not re-dispatch; re-poll, and escalate if it persists.`,
      };
    }

    return {
      state: "gate-missing",
      reason: `no "${CI_GATE_CHECK_NAME}" check found on this SHA in the rollup or head-SHA check-runs — CI likely never ran`,
    };
  }

  // Shape-agnostic: an entry may be a CheckRun or a StatusContext, and the two
  // describe completion with entirely different fields (see
  // `describeGateOutcome`).
  const outcome = resolveGateOutcome(gates);

  if (!outcome.settled) {
    return {
      state: "pending",
      reason: `CI Gate is still ${outcome.detail}`,
    };
  }

  if (outcome.success) {
    return { state: "green", reason: "CI Gate succeeded" };
  }

  return {
    state: "failed",
    reason: `CI Gate concluded ${outcome.detail}`,
  };
}

/**
 * Classify one PR. Fetchers are injected so the wiring is testable without
 * GitHub. A check-runs fetch failure (fetcher returns `null`) is surfaced to
 * the classifier as `checkRunsFetchFailed` — never silently as "no runs".
 *
 * @param {string} prNumber
 * @param {{ viewPr: (pr: string) => {statusCheckRollup?: unknown[], headRefOid: string}, fetchCheckRuns: (sha: string) => unknown[]|null }} deps
 */
export function evaluatePr(prNumber, { viewPr, fetchCheckRuns }) {
  const prView = viewPr(prNumber);
  const checkRuns = fetchCheckRuns(prView.headRefOid);
  // Cloud REST-only mode (#8494): no GraphQL rollup, so derive one from the
  // head-SHA check-runs (the documented implement-queue cloud default).
  const rollup = Array.isArray(prView.statusCheckRollup)
    ? prView.statusCheckRollup
    : (checkRuns ?? []).map((run) => ({
        name: run?.name,
        status: typeof run?.status === "string" ? run.status.toUpperCase() : undefined,
        conclusion: typeof run?.conclusion === "string" ? run.conclusion.toUpperCase() : null,
        startedAt: run?.started_at,
        completedAt: run?.completed_at,
      }));
  return classifyCiGateStatus(rollup, checkRuns ?? [], {
    checkRunsFetchFailed: checkRuns === null,
  });
}

/**
 * True for the verbatim error CCR sessions return for any GraphQL-backed `gh`
 * subcommand (#8494).
 * @param {unknown} error
 */
export function isGraphqlBlocked(error) {
  const text = `${error?.message ?? ""}${error?.stderr ?? ""}`;
  return text.includes("GitHub GraphQL is not available from Claude Code sessions");
}

/** `gh pr view`, falling back to REST (head SHA only, no rollup) when GraphQL is blocked. */
function viewPrWithRestFallback(pr) {
  try {
    return JSON.parse(
      execFileSync("gh", ["pr", "view", pr, "--json", "statusCheckRollup,headRefOid"], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
      })
    );
  } catch (error) {
    if (!isGraphqlBlocked(error)) throw error;
    const headRefOid = execFileSync(
      "gh",
      ["api", `repos/{owner}/{repo}/pulls/${pr}`, "--jq", ".head.sha"],
      { encoding: "utf-8" }
    ).trim();
    return { statusCheckRollup: null, headRefOid };
  }
}

/**
 * CLI entry: prints the classification for `--pr <N>`.
 */
function run() {
  const args = process.argv.slice(3);
  const prIdx = args.indexOf("--pr");
  const prNumber = prIdx !== -1 ? args[prIdx + 1] : null;

  if (process.argv[2] !== "check" || !prNumber) {
    console.error("Usage: ci-gate-status.mjs check --pr <N>");
    process.exit(1);
  }

  const result = evaluatePr(prNumber, {
    viewPr: viewPrWithRestFallback,
    fetchCheckRuns: fetchHeadShaCheckRuns,
  });

  console.log(JSON.stringify(result));
}

/**
 * Fetches the head SHA's raw check-runs (up to 100 — comfortably above the
 * ~31-job CI suite even doubled by a couple of dispatches). Returns `null` on
 * any fetch failure rather than throwing; `evaluatePr` turns that into the
 * `unknown` state when it matters (#6290).
 *
 * `per_page` is embedded in the URL, not passed via `-F` — `gh api` switches
 * a GET to POST the moment any `-f`/`-F` field is present, and `POST
 * .../check-runs` 404s (confirmed live against this repo while building this
 * fix).
 */
export function fetchHeadShaCheckRuns(headSha) {
  try {
    const response = JSON.parse(
      execFileSync(
        "gh",
        ["api", `repos/{owner}/{repo}/commits/${headSha}/check-runs?per_page=100`],
        {
          encoding: "utf-8",
        }
      )
    );
    return Array.isArray(response.check_runs) ? response.check_runs : null;
  } catch {
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run();
}
