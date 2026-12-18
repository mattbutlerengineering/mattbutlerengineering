#!/usr/bin/env node

/**
 * Scheduled Workflow Health — detects scheduled workflows failing N runs in
 * a row (#4276).
 *
 * `ci-monitor` watches `main` and open PRs. Nothing watches the scheduled
 * fleet: a scheduled workflow can fail every run indefinitely without
 * reddening any required check, without blocking any merge, and without any
 * routine noticing. `release.yml` (370 consecutive failures over 30 days)
 * and `chaos-agent.yml` (6 consecutive Monday failures) both survived weeks
 * this way, found only by a human-read weekly retro.
 *
 * This script enumerates every workflow under `.github/workflows/` that
 * carries a `schedule:` trigger, inspects each one's last N runs where
 * `event == "schedule"`, and files one deterministically-titled `ci-fix`
 * issue per workflow whose last N runs are all failures. Runs with
 * conclusion `cancelled` or `skipped` are excluded from the streak (a
 * superseded or correctly-gated run is not a defect — see
 * `dependabot-auto-merge.yml`, which is `skipped` by design on most runs), and a
 * workflow with fewer than N completed runs is `insufficient-history`, never
 * reported as failing.
 *
 * Design mirrors `revert-watchdog.mjs`: pure title/body/decision functions,
 * unit-tested without the network; GitHub mutations live behind injected
 * callbacks, and issue-filing dedup routes through the shared `fileIssue()`
 * seam so a rerun for the same still-failing workflow skips (still open) or
 * reopens (previously closed) instead of filing a duplicate every day.
 *
 * Usage:
 *   node scripts/scheduled-workflow-health.mjs [--threshold <n>]
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGhClient, COORDINATION_LABELS } from "@mbe/gh-client";
import { parseWorkflow } from "./lib/workflow.mjs";
import { fileIssueBySearch, ghIssueDeps } from "./lib/issue-filing.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

/** Default number of consecutive scheduled runs required to flag a streak. */
export const DEFAULT_THRESHOLD = 3;

const EXCLUDED_CONCLUSIONS = new Set(["cancelled", "skipped"]);

/**
 * Workflow files whose `cancelled` conclusion means "the job hit its
 * `timeout-minutes`", not "superseded". GitHub reports a timed-out job as
 * `cancelled`, which the streak detector otherwise ignores, so
 * `nightly-compliance.yml` was cancelled on 11 of 12 nights with no issue
 * filed (#8376). Only list a workflow here if nothing else cancels its
 * scheduled runs: give it a per-event concurrency group so a dispatch never
 * supersedes the scheduled run (pinned by nightly-compliance-workflow.test.mjs).
 */
export const CANCELLED_IS_FAILURE_WORKFLOW_FILES = ["nightly-compliance.yml"];

/**
 * True when the workflow file changed after every failing run in the window —
 * i.e. the evidence predates the fix, so the streak says nothing about the
 * workflow's current state.
 *
 * Returns false (keep the detection) whenever the comparison cannot be made:
 * no timestamp, an unparseable one, or any run missing `createdAt`.
 *
 * @param {Array<{createdAt?: string}>} failingRuns
 * @param {string|undefined} workflowModifiedAt
 * @returns {boolean}
 */
export function allFailuresPrecede(failingRuns, workflowModifiedAt) {
  const modifiedMs = Date.parse(workflowModifiedAt ?? "");
  if (!Number.isFinite(modifiedMs)) return false;
  if (failingRuns.length === 0) return false;

  return failingRuns.every((run) => {
    const runMs = Date.parse(run?.createdAt ?? "");
    return Number.isFinite(runMs) && runMs < modifiedMs;
  });
}

/**
 * The only events whose success re-runs the SAME work the schedule does, and
 * so can stand in for a scheduled run.
 *
 * A high-frequency trigger cannot, even on the same workflow file. Five
 * scheduled workflows carry one: `codeql.yml` (`pull_request`),
 * `reviewed-merge.yml` (`pull_request_target`, `workflow_run`),
 * `automation-pr-rescue.yml` and `auto-rollback.yml` (`workflow_run`), and
 * `merge-queue.yml` (`pull_request_target`). Those runs land on pull-request
 * and `workflow_run` activity rather than on the schedule, and keep
 * re-landing, so their successes would always postdate the newest scheduled
 * failure and suppress a genuine streak forever rather than for one period.
 * They are also not the same work: `codeql.yml`'s
 * `pull_request` matrix is narrowed to the languages the diff touches
 * (`scripts/codeql-language-scope.mjs`) while its weekly run analyses all of
 * them, so an `Analyze (python)` failure is invisible to every PR run by
 * design.
 *
 * A `workflow_dispatch` success can still clear a streak it did not really
 * fix, where a dispatch input narrows the work (`branch-cleanup.yml`'s
 * `dry_run` defaults to `true`). That is accepted because it is bounded: the
 * window is the newest N runs, so the next scheduled failure postdates the
 * dispatch success and the streak is filed again. A high-frequency trigger has
 * no such bound, which is the whole distinction.
 */
export const REMEDIATION_SUCCESS_EVENTS = new Set(["schedule", "workflow_dispatch"]);

/**
 * Pure: the newest `createdAt` among runs that concluded `success` on an event
 * in {@link REMEDIATION_SUCCESS_EVENTS}, or `undefined` when there is none (no
 * runs, no qualifying success, or no parseable timestamp on one). Does not
 * trust list order.
 *
 * A run whose `event` is missing does NOT qualify, so the guard this feeds
 * fails open — keeps the detection — rather than clearing a streak on a run
 * whose trigger it cannot identify.
 *
 * @param {Array<{conclusion?: string|null, createdAt?: string, event?: string}>|undefined} runs
 * @returns {string|undefined}
 */
export function newestRemediatingSuccessAt(runs) {
  let bestMs = -Infinity;
  let best;
  for (const run of runs ?? []) {
    if (run?.conclusion !== "success") continue;
    if (!REMEDIATION_SUCCESS_EVENTS.has(run.event)) continue;
    const ms = Date.parse(run.createdAt ?? "");
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      best = run.createdAt;
    }
  }
  return best;
}

/**
 * True when a successful run postdates every failing run in the window — i.e.
 * the workflow has since been seen green, so the streak no longer describes
 * its current state.
 *
 * The companion to `allFailuresPrecede` above, for the fix that did NOT touch
 * the workflow file. `allFailuresPrecede` can only see a fix to
 * `.github/workflows/<x>.yml`; a scheduled workflow broken by a change
 * elsewhere, fixed elsewhere, and then verified by a manual
 * `workflow_dispatch` re-run has no signal it can read (#11746: `Release`
 * broken by a mixed changeset file, fixed by #11745 at 2026-12-11T01:39:18Z,
 * green on dispatch at 02:54:12Z, still reopened as a `failing-streak` at
 * ~15:10Z because the scheduled arm fetches `--event schedule` only).
 *
 * Returns false (keep the detection) whenever the comparison cannot be made:
 * no timestamp, an unparseable one, no failing runs, or any run missing
 * `createdAt`.
 *
 * @param {Array<{createdAt?: string}>} failingRuns
 * @param {string|undefined} latestSuccessAt
 * @returns {boolean}
 */
export function successPostdatesFailures(failingRuns, latestSuccessAt) {
  const successMs = Date.parse(latestSuccessAt ?? "");
  if (!Number.isFinite(successMs)) return false;
  if (!Array.isArray(failingRuns) || failingRuns.length === 0) return false;

  return failingRuns.every((run) => {
    const runMs = Date.parse(run?.createdAt ?? "");
    return Number.isFinite(runMs) && runMs < successMs;
  });
}

/**
 * Pure: the `gh run list` args that find a scheduled workflow's newest
 * successful run, across events, for {@link newestRemediatingSuccessAt} to
 * narrow to the qualifying ones.
 *
 * Deliberately carries no `--status` and no `--event`: `@mbe/gh-client`'s REST
 * fallback emulates neither (`EMULATED_FLAGS` in `rest-runner.ts`), so a
 * `--status success` fetch would return the newest run of any status in every
 * cloud session and this would then read a failure as the success that clears
 * the streak. Both are filtered client-side instead, which behaves identically
 * on either transport. `event` is in the requested fields for exactly that
 * reason — the narrowing cannot be pushed into the query.
 *
 * `cadenceFailureThreshold` only ever lowers a workflow's threshold
 * (`Math.min`), so `threshold + 5` always reaches past the widest streak
 * window. A qualifying success further back than that is simply not found,
 * which keeps the detection.
 */
export function latestSuccessRunArgs(workflowRef, threshold) {
  return [
    "--workflow",
    workflowRef,
    "--limit",
    String(threshold + 5),
    "--json",
    "conclusion,createdAt,event",
  ];
}

/**
 * Pure, network-free decision: classifies a scheduled workflow's health from
 * its recent runs (newest first). Runs with conclusion `cancelled` or
 * `skipped` are excluded from the streak entirely, rather than counted as
 * failures or as breaking a streak.
 *
 * `workflowModifiedAt` (optional, ISO-8601) is when the workflow file itself
 * last changed. Without it the classifier cannot tell a chronically broken
 * workflow from one that was broken, fixed, and simply has not run on its
 * schedule yet — on the detector's first live run that was 2 of 5 findings
 * (#4287, and #4290 by 1h39m). When every failing run in the window predates
 * that timestamp the workflow is `awaiting-rerun`, not `failing-streak`.
 *
 * Absent, unparseable, or uncomparable inputs (runs with no `createdAt`)
 * deliberately fall back to the previous behavior: a noisy detection is
 * recoverable, a silently suppressed one is not.
 *
 * @param {{runs: Array<{conclusion?: string|null, createdAt?: string}>, threshold?: number, workflowModifiedAt?: string}} args
 * @returns {{status: "healthy"|"failing-streak"|"insufficient-history"|"awaiting-rerun", streak: number, failingRuns: Array}}
 */
export function classifyScheduledWorkflowHealth({
  runs,
  threshold = DEFAULT_THRESHOLD,
  workflowModifiedAt,
  cancelledCountsAsFailure = false,
}) {
  // Every comparison against NaN is false, so an unvalidated threshold does not
  // fail loudly — it falls through to `slice(0, NaN)` → [] → `[].every(...)`,
  // which is vacuously true, classifying EVERY workflow as a failing streak and
  // filing a ci-fix issue for each. Thresholds of 0 or a negative reach the same
  // vacuous window by a different route. Fail back to the default instead.
  const effectiveThreshold =
    Number.isInteger(threshold) && threshold > 0 ? threshold : DEFAULT_THRESHOLD;

  const isFailure = (run) =>
    run.conclusion === "failure" || (cancelledCountsAsFailure && run.conclusion === "cancelled");
  // A run with no conclusion yet (queued / in progress) is not evidence either
  // way: counted, a merge burst's always-running head run breaks every streak
  // (#10220). Same rule as `classifyFailureRate` below.
  const relevant = (runs ?? []).filter(
    (run) =>
      Boolean(run?.conclusion) &&
      (!EXCLUDED_CONCLUSIONS.has(run.conclusion) || (cancelledCountsAsFailure && isFailure(run)))
  );

  if (relevant.length < effectiveThreshold) {
    return { status: "insufficient-history", streak: relevant.length, failingRuns: [] };
  }

  const window = relevant.slice(0, effectiveThreshold);
  const isFailingStreak = window.every(isFailure);

  if (!isFailingStreak) {
    return { status: "healthy", streak: 0, failingRuns: [] };
  }

  if (allFailuresPrecede(window, workflowModifiedAt)) {
    return { status: "awaiting-rerun", streak: effectiveThreshold, failingRuns: window };
  }

  return { status: "failing-streak", streak: effectiveThreshold, failingRuns: window };
}

/**
 * Pure: true when `source` (a workflow YAML file's raw text) declares a
 * `schedule:` trigger under its `on:` mapping (any YAML form). Reads the
 * parsed triggers, so an unrelated `schedule:`-named key elsewhere in the
 * file (job step, etc.) never matches.
 *
 * @param {string} source
 * @returns {boolean}
 */
export function hasScheduleTrigger(source) {
  return "schedule" in parseWorkflow(source).on;
}

const WORKFLOW_NAME_PATTERN = /^name:\s*(.+)\s*$/m;

/**
 * Enumerates every `.yml`/`.yaml` file under `workflowsDir` that carries a
 * `schedule:` trigger, sorted by file name for deterministic output.
 *
 * @param {string} workflowsDir
 * @returns {Array<{name: string, file: string, path: string}>}
 */
export function findScheduledWorkflows(workflowsDir) {
  const files = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/.test(f));

  return files
    .map((file) => ({ file, source: readFileSync(join(workflowsDir, file), "utf-8") }))
    .filter(({ source }) => hasScheduleTrigger(source))
    .map(({ file, source }) => {
      const nameMatch = WORKFLOW_NAME_PATTERN.exec(source);
      return {
        name: nameMatch ? nameMatch[1].trim() : file,
        file,
        path: `.github/workflows/${file}`,
      };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * Explicit, never-a-glob list of deploy workflows that must be evaluated for
 * a consecutive-failure streak regardless of trigger event (#5343). Deploy
 * workflows trigger on `push`/`workflow_run`/`workflow_dispatch`, never
 * `schedule` — `findScheduledWorkflows()` structurally cannot see them, so a
 * 40-run failure streak on `pulumi-up.yml` produced zero automated notice.
 * Per the `rialto-web-e2e.yml` precedent (gotchas.md § Build / pnpm /
 * turbo), a glob (e.g. `deploy-*.yml`) fails silently in either direction —
 * this list is the deliberate alternative.
 */
export const DEPLOY_WORKFLOW_FILES = ["deploy-services.yml", "deploy-static.yml", "pulumi-up.yml"];

/**
 * Enumerates the fixed `DEPLOY_WORKFLOW_FILES` set that actually exist under
 * `workflowsDir`, sorted by file name for deterministic output. Unlike
 * `findScheduledWorkflows()`, this does not inspect each file's `on:` block
 * at all — membership in the explicit list is the only criterion.
 *
 * @param {string} workflowsDir
 * @returns {Array<{name: string, file: string, path: string}>}
 */
export function findDeployWorkflows(workflowsDir) {
  return findListedWorkflows(workflowsDir, DEPLOY_WORKFLOW_FILES);
}

const DEPLOY_COMMAND_PATTERN =
  /\bdoctl\s+apps\s+create-deployment\b|\bwrangler(?:@[\w.-]+)?\s+deploy\b|\bpulumi(?:@[\w.-]+)?\s+up\b/;

/**
 * True when `step` executes a real deploy, by either signal the repo's actual
 * deploy workflows use: a version-pinned shell command (`wrangler@3.114.17
 * deploy`, `doctl apps create-deployment`) that a literal, unpinned command
 * string never matches, or a `pulumi/actions` step whose `command` input is
 * `up` — `preview` and `refresh` are read-only/state-only and must not match,
 * which is why this reads the action's own command rather than its mere
 * presence (`pulumi-preview.yml` uses the same action with `command: preview`).
 */
function stepPerformsDeploy(step) {
  if (typeof step.run === "string" && DEPLOY_COMMAND_PATTERN.test(step.run)) return true;
  if (typeof step.uses === "string" && /^pulumi\/actions(?:@|$)/.test(step.uses)) {
    return step.with?.command === "up";
  }
  return false;
}

/**
 * Pure: true when `source` (a workflow YAML file's raw text) performs a real
 * deploy, by inspecting every job's steps rather than grepping the raw text
 * for a literal, unpinned command string (#8394). Membership in the deploy
 * arm cannot be derived from trigger shape — deploy workflows share
 * `push`/`workflow_run`/`workflow_dispatch` with ordinary CI workflows — so
 * the deploy *command* is the only discriminating signal, and it must
 * tolerate both a version-pinned shell invocation and an action-based one.
 *
 * @param {string} source
 * @returns {boolean}
 */
export function looksLikeDeployWorkflow(source) {
  const { jobs } = parseWorkflow(source);
  return Object.values(jobs).some((job) => job.steps.some(stepPerformsDeploy));
}

/**
 * Workflows whose content matches `looksLikeDeployWorkflow()` but
 * deliberately need no deploy-arm watch, each mapped to the written reason.
 * Mirrors `MAIN_PUSH_WATCH_EXEMPT_FILES`'s role for the main-push arm (#8393):
 * `findUnwatchedDeployWorkflows()` reports anything that performs a deploy
 * and is in neither set, so the exemption is a decision someone has to write
 * down rather than an omission.
 */
export const DEPLOY_WATCH_EXEMPT_FILES = {
  "preview-deploy.yml":
    "pull_request-triggered only -- deploys ephemeral PR preview workers, never runs on main.",
};

/**
 * The completeness guard for the deploy arm (#8394). `DEPLOY_WORKFLOW_FILES`
 * is explicit by design, but nothing asserted that every workflow performing
 * a deploy had joined it or an exemption — the same gap #7601 closed for the
 * main-push arm, closed here for the deploy arm. Returns every workflow
 * whose content performs a deploy and is in neither `DEPLOY_WORKFLOW_FILES`
 * nor `DEPLOY_WATCH_EXEMPT_FILES`. A test asserts this is empty against the
 * real `.github/workflows`, so a new deploy workflow fails CI until it is
 * watched or exempted on purpose.
 *
 * @param {string} workflowsDir
 * @returns {Array<{name: string, file: string, path: string}>}
 */
export function findUnwatchedDeployWorkflows(workflowsDir) {
  return readdirSync(workflowsDir)
    .filter((file) => /\.ya?ml$/.test(file))
    .filter((file) => !DEPLOY_WORKFLOW_FILES.includes(file) && !(file in DEPLOY_WATCH_EXEMPT_FILES))
    .map((file) => ({ file, source: readFileSync(join(workflowsDir, file), "utf-8") }))
    .filter(({ source }) => looksLikeDeployWorkflow(source))
    .map(({ file, source }) => {
      const nameMatch = WORKFLOW_NAME_PATTERN.exec(source);
      return {
        name: nameMatch ? nameMatch[1].trim() : file,
        file,
        path: `.github/workflows/${file}`,
      };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * Explicit, never-a-glob list of push-triggered ADVISORY workflows on `main`
 * (#6955). They are not in `CI Gate`'s `needs`, so nothing blocks on them, and
 * they have neither a `schedule:` trigger nor a place in
 * `DEPLOY_WORKFLOW_FILES` — one could stay red on `main` indefinitely with no
 * issue filed. Same never-a-glob rationale as `DEPLOY_WORKFLOW_FILES`.
 */
export const MAIN_PUSH_WORKFLOW_FILES = [
  // `adr-check.yml` was here until #10009 removed its `push:` arm (ci.yml's
  // `static-checks` already runs check-adr on every push). It is now a
  // pull-request-only workflow, so it is not a main-push workflow to watch and
  // needs no `MAIN_PUSH_WATCH_EXEMPT_FILES` entry either --
  // `findUnwatchedMainPushWorkflows()` only reports workflows that can fire on
  // a push to `main`.
  "apps-visual.yml",
  "e2e-screenshots.yml",
  "instruction-regression.yml",
  "post-merge.yml",
  "rialto-visual.yml",
  "rialto-web-e2e.yml",
  "secret-scan.yml",
  "storybook.yml",
];

/**
 * Workflows that push to `main` but deliberately need no streak watch, each
 * mapped to the reason. Membership here is the ONLY sanctioned way for a
 * push-to-main workflow to be absent from `MAIN_PUSH_WORKFLOW_FILES` --
 * `findUnwatchedMainPushWorkflows()` reports anything in neither set, so the
 * exemption is a decision someone has to write down rather than an omission.
 */
export const MAIN_PUSH_WATCH_EXEMPT_FILES = {
  "ci.yml":
    "CI Gate is the sole required check on main, so a red CI Gate blocks every " +
    "merge and cannot sit red unnoticed (gotchas.md, ADR-027).",
};

/**
 * Pure: true when `source` declares a `push:` trigger that can fire on `main`.
 * Reads the parsed triggers, so every YAML form (flow list, block list, scalar
 * `on: push`) is handled identically.
 *
 * Fails CLOSED on an unfiltered push. `on: push` with no `branches` fires on
 * every branch, `main` included, so it qualifies -- reading it as "not a
 * main-push workflow" would leave it watched by nothing and reported by
 * nothing, which is the exact silent gap this arm exists to close. Only an
 * explicit filter that excludes `main` makes it false.
 *
 * Filters are read through `asList`, so a scalar (`branches: main`) and a
 * sequence (`branches: [main]`) take the same path and cannot drift apart.
 *
 * @param {string} source
 * @returns {boolean}
 */
export function hasMainPushTrigger(source) {
  const { push } = parseWorkflow(source).on;
  if (push == null) return false;

  const branches = asList(push.branches);
  if (branches.length > 0) return branches.includes("main");

  const ignored = asList(push["branches-ignore"]);
  if (ignored.length > 0) return !ignored.includes("main");

  // A tag filter with no branch filter fires only for matching tags, never on
  // a branch push -- so it is not a main-push workflow, and reporting it as
  // one would make this guard cry wolf on the next tag-triggered workflow.
  if (asList(push.tags).length > 0 || asList(push["tags-ignore"]).length > 0) return false;

  return true;
}

/** A YAML field that may be written as a scalar or a sequence, as a list. */
function asList(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * The completeness guard for the main-push arm (#7601).
 *
 * The three watch lists are explicit by design, but nothing asserted that
 * every QUALIFYING workflow had joined one: `rialto-web-e2e.yml` was in none
 * of them and sat red on `main` for 5d 8h across 28 runs while the same
 * detector filed issues for its listed siblings. Fixing that by appending one
 * file left the next new advisory workflow free to repeat it.
 *
 * Returns every workflow that pushes to `main`, carries no `schedule:`
 * trigger, is not a deploy workflow, and is in neither
 * `MAIN_PUSH_WORKFLOW_FILES` nor `MAIN_PUSH_WATCH_EXEMPT_FILES` -- i.e. every
 * workflow that can currently stay red on `main` with no issue filed. A test
 * asserts this is empty against the real `.github/workflows`, so a new
 * advisory workflow fails CI until it is watched or exempted on purpose.
 *
 * @param {string} workflowsDir
 * @returns {Array<{name: string, file: string, path: string}>}
 */
export function findUnwatchedMainPushWorkflows(workflowsDir) {
  return readdirSync(workflowsDir)
    .filter((file) => /\.ya?ml$/.test(file))
    .filter(
      (file) =>
        !MAIN_PUSH_WORKFLOW_FILES.includes(file) &&
        !DEPLOY_WORKFLOW_FILES.includes(file) &&
        !(file in MAIN_PUSH_WATCH_EXEMPT_FILES)
    )
    .map((file) => ({ file, source: readFileSync(join(workflowsDir, file), "utf-8") }))
    .filter(({ source }) => hasMainPushTrigger(source) && !hasScheduleTrigger(source))
    .map(({ file, source }) => {
      const nameMatch = WORKFLOW_NAME_PATTERN.exec(source);
      return {
        name: nameMatch ? nameMatch[1].trim() : file,
        file,
        path: `.github/workflows/${file}`,
      };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
}

/** Mirrors `findDeployWorkflows` for `MAIN_PUSH_WORKFLOW_FILES`. */
export function findMainPushWorkflows(workflowsDir) {
  return findListedWorkflows(workflowsDir, MAIN_PUSH_WORKFLOW_FILES);
}

/**
 * Pure: the `gh run list` args for the main-push arm. `--branch main --event
 * push` keeps PR runs out — they fail for PR-specific reasons and must not
 * count (same lesson as the `ciHealth` sensor's `--branch main` fix, #4538).
 *
 * The limit is a floor of `MAIN_PUSH_STREAK_FETCH_LIMIT`, not `threshold + 5`:
 * a shared concurrency group cancels pending runs in a merge burst, and the
 * classifier drops `cancelled` runs, so a narrow fetch left too few usable
 * runs to see a red streak (#10220). Still one API call (one page is 100).
 */
export const MAIN_PUSH_STREAK_FETCH_LIMIT = 50;

export function mainPushRunArgs(workflowRef, threshold) {
  return [
    "--workflow",
    workflowRef,
    "--branch",
    "main",
    "--event",
    "push",
    "--limit",
    String(Math.max(threshold + 5, MAIN_PUSH_STREAK_FETCH_LIMIT)),
    "--json",
    "conclusion,url,createdAt",
  ];
}

function findListedWorkflows(workflowsDir, files) {
  return files
    .filter((file) => existsSync(join(workflowsDir, file)))
    .map((file) => {
      const source = readFileSync(join(workflowsDir, file), "utf-8");
      const nameMatch = WORKFLOW_NAME_PATTERN.exec(source);
      return {
        name: nameMatch ? nameMatch[1].trim() : file,
        file,
        path: `.github/workflows/${file}`,
      };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * What `gh run list --workflow` is asked for. The file name is unique; the
 * `name:` is not (`codeql.yml` and GitHub's dynamic code-scanning workflow are
 * both `CodeQL`, which made `gh` fail and abort the whole check, #10999).
 * Titles and dedupe keys stay on `name`.
 *
 * @param {{name: string, file?: string}} workflow
 * @returns {string}
 */
function runLookupRef(workflow) {
  return workflow.file ?? workflow.name;
}

/**
 * ## Recency / missed-run detection (#5815)
 *
 * `classifyScheduledWorkflowHealth()` above only ever asks "did recent runs
 * fail?" — a workflow that never executes has no failed runs to streak, so
 * its non-execution is structurally invisible to it. Both
 * `routine-liveness.yml` and this script's own workflow silently skipped a
 * day (2026-09-22/23) with zero automated notice. This section adds an
 * independent check — "did a run happen at all, recently enough?" — kept
 * fully separate from the failing-streak machinery above: distinct status
 * enum, distinct title pattern, distinct dedupe key namespace, and a
 * separate orchestrator (`runScheduledWorkflowRecencyCheck`) so neither can
 * be conflated with the other or with plain "healthy"/"success".
 */

/**
 * Overdue tolerance, in hours, layered on top of `periodDays`. Every
 * observed run of `routine-liveness.yml` and `scheduled-workflow-health.yml`
 * over 2026-09-20 -> 2026-09-27 started 4h51m-6h54m after its scheduled
 * minute — ordinary GitHub scheduling delay, not a defect. 12h clears that
 * measured ceiling (6h54m) with comfortable margin so a routinely-late daily
 * workflow is never misreported as overdue.
 */
export const DEFAULT_OVERDUE_TOLERANCE_HOURS = 12;

/**
 * Floor on the whole overdue budget. A sub-daily cron's `period + 12h` is too
 * tight: GitHub dropped `stale-in-progress.yml` (2-hourly) for 15h and the
 * detector reopened #11747 three times. Daily and slower budgets exceed this.
 */
const MIN_OVERDUE_BUDGET_HOURS = 24;

const HOUR_MS = 60 * 60 * 1000;

/**
 * Pure, network-free: classifies how recently a scheduled workflow last ran,
 * independent of whether that run passed or failed. Returns one of four
 * mutually-exclusive states and never reports "fresh" when recency cannot be
 * established — an unparseable timestamp or an unusable period fails closed
 * to `undeterminable` rather than guessing fine, matching this repo's
 * convention elsewhere (e.g. `allFailuresPrecede` above,
 * `isTransientAuditError`): a noisy detection is recoverable, a silently
 * suppressed one is not.
 *
 * - `never-ran`: no `lastRunAt` at all.
 * - `undeterminable`: `lastRunAt` present but unparseable, or `periodDays`
 *   is not a finite positive number.
 * - `overdue`: last run older than `periodDays` plus `toleranceHours`, and
 *   older than `MIN_OVERDUE_BUDGET_HOURS`.
 * - `awaiting-rerun`: otherwise `overdue`, but the workflow file itself (its
 *   schedule included) changed more recently than one full budget window
 *   ago — the new schedule has not yet had a chance to fire, so the old
 *   `lastRunAt` says nothing about whether it will (#12328: a cron edited
 *   from Sunday to Saturday 15:23 UTC left the last *schedule*-triggered run
 *   stuck at its pre-edit value until the new cron's first Saturday,
 *   reopening the same ci-fix issue on every check in between).
 * - `fresh`: last run within that budget.
 *
 * @param {{lastRunAt?: string|null, periodDays: number, nowMs: number, toleranceHours?: number, workflowModifiedAt?: string}} args
 * @returns {{status: "fresh"|"overdue"|"awaiting-rerun"|"never-ran"|"undeterminable", ageHours: number|null}}
 */
export function classifyRunRecency({
  lastRunAt,
  periodDays,
  nowMs,
  toleranceHours = DEFAULT_OVERDUE_TOLERANCE_HOURS,
  workflowModifiedAt,
}) {
  if (lastRunAt === null || lastRunAt === undefined || lastRunAt === "") {
    return { status: "never-ran", ageHours: null };
  }

  const lastRunMs = Date.parse(lastRunAt);
  const isValidPeriod = Number.isFinite(periodDays) && periodDays > 0;
  if (!Number.isFinite(lastRunMs) || !isValidPeriod || !Number.isFinite(nowMs)) {
    return { status: "undeterminable", ageHours: null };
  }

  const ageHours = (nowMs - lastRunMs) / HOUR_MS;
  const budgetHours = Math.max(periodDays * 24 + toleranceHours, MIN_OVERDUE_BUDGET_HOURS);
  const roundedAgeHours = Math.round(ageHours * 100) / 100;

  if (ageHours <= budgetHours) {
    return { status: "fresh", ageHours: roundedAgeHours };
  }

  const modifiedMs = Date.parse(workflowModifiedAt ?? "");
  if (Number.isFinite(modifiedMs) && (nowMs - modifiedMs) / HOUR_MS <= budgetHours) {
    return { status: "awaiting-rerun", ageHours: roundedAgeHours };
  }

  return { status: "overdue", ageHours: roundedAgeHours };
}

/**
 * Pure: extracts every `cron:` expression from a workflow file's `schedule:`
 * trigger, read from the parsed `on:` mapping so a `cron:`-named key
 * elsewhere in the file can never leak in.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function extractScheduleCrons(source) {
  const schedule = parseWorkflow(source).on.schedule;
  return Array.isArray(schedule)
    ? schedule.map((entry) => String(entry?.cron ?? "").trim()).filter(Boolean)
    : [];
}

/**
 * Best-effort period, in days, implied by a workflow's cron expression(s).
 * Deliberately conservative: any pattern this can't classify with confidence
 * returns `null` rather than guessing — a wrong guess would either miss a
 * real gap or flood `ci-fix` issues on a workflow that is actually fine.
 * Supported shapes:
 *   - `min hour * * *` (fixed minute+hour, every day) -> 1
 *   - `min hour * * <dow>` (fixed day-of-week, not `*`) -> 7
 *   - `min * * * *` (hourly) -> 1/24
 *   - `min *\/N * * *` (every N hours, 1 <= N <= 23) -> N/24
 * Multiple schedule entries, minute wildcards/steps, hour lists/ranges, any
 * dom/month constraint, or a dow constraint on a sub-daily hour return `null`
 * (undeterminable).
 *
 * Staleness tolerance for sub-daily crons: `classifyRunRecency` adds
 * `DEFAULT_OVERDUE_TOLERANCE_HOURS` (12h) to the period, so an hourly cron is
 * flagged only after 24h (`MIN_OVERDUE_BUDGET_HOURS`) without a run — clearing GitHub's measured 5-7h
 * scheduling delay and several skipped runs, so one delayed run never files.
 *
 * @param {string[]} crons
 * @returns {number|null}
 */
export function estimateCronPeriodDays(crons) {
  if (!Array.isArray(crons) || crons.length !== 1) return null;

  const fields = crons[0].trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, dom, month, dow] = fields;

  const isFixed = (field) => /^\d+$/.test(field);
  if (!isFixed(minute) || dom !== "*" || month !== "*") return null;

  if (hour === "*" || /^\*\/\d+$/.test(hour)) {
    const stepHours = hour === "*" ? 1 : Number(hour.slice(2));
    if (dow !== "*" || stepHours < 1 || stepHours > 23) return null;
    return stepHours / 24;
  }

  if (!isFixed(hour)) return null;
  if (dow === "*") return 1;
  return isFixed(dow) ? 7 : null;
}

/**
 * Cadence estimate for the failure-streak threshold only. Same as
 * `estimateCronPeriodDays`, plus one more shape: a fixed day-of-month with
 * every month and every weekday (`min hour <dom> * *`) -> 31 (the longest
 * gap between two runs). Kept separate so the recency check's behaviour
 * does not change: monthly workflows stay `undeterminable` there.
 *
 * @param {string[]} crons
 * @returns {number|null}
 */
export function estimateFailureCadenceDays(crons) {
  const base = estimateCronPeriodDays(crons);
  if (base !== null) return base;
  if (!Array.isArray(crons) || crons.length !== 1) return null;
  const fields = crons[0].trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, dom, month, dow] = fields;
  const isFixed = (field) => /^\d+$/.test(field);
  return isFixed(minute) && isFixed(hour) && isFixed(dom) && month === "*" && dow === "*"
    ? 31
    : null;
}

/**
 * Pure: scales the consecutive-failure threshold to a workflow's cadence
 * (backlog seed: three failures of a monthly job take three months to flag).
 * Rule: period >= 28 days -> 1 failure; period >= 7 days -> 2; faster, or an
 * unknown/invalid cadence -> `base` unchanged. Never raises `base`.
 *
 * @param {number|null|undefined} periodDays
 * @param {number} base
 * @returns {number}
 */
export function cadenceFailureThreshold(periodDays, base) {
  if (!Number.isFinite(periodDays) || periodDays <= 0) return base;
  if (periodDays >= 28) return Math.min(base, 1);
  if (periodDays >= 7) return Math.min(base, 2);
  return base;
}

/**
 * Reads a workflow file directly off disk (no git involved — unlike
 * `resolveWorkflowModifiedAt`, this only needs the file's current content)
 * and estimates its cron period. Returns `null` on any failure — missing
 * file, unreadable, or a schedule shape `estimateCronPeriodDays` doesn't
 * support — which `classifyRunRecency` treats as `undeterminable`, never as
 * "fine".
 *
 * @param {string} workflowFile file name only, e.g. "routine-liveness.yml"
 * @param {{workflowsDir?: string, readFile?: typeof readFileSync}} [deps]
 * @returns {number|null}
 */
export function resolveWorkflowPeriodDays(
  workflowFile,
  {
    workflowsDir = join(ROOT, ".github", "workflows"),
    readFile = readFileSync,
    estimate = estimateCronPeriodDays,
  } = {}
) {
  try {
    const source = readFile(join(workflowsDir, workflowFile), "utf-8");
    return estimate(extractScheduleCrons(source));
  } catch {
    return null;
  }
}

/**
 * Pure: builds the deterministic missed-run ci-fix title so re-runs dedupe
 * by title match. Deliberately excludes any numeric age/streak value —
 * unlike `buildScheduledFailureTitle`'s streak (constant once a threshold is
 * hit), the age of an overdue run keeps growing, so embedding it would break
 * dedup across runs.
 */
export function buildMissedRunTitle(workflowName) {
  return `ci-fix: ${workflowName} missed its scheduled run`;
}

const MISSED_RUN_TITLE_PATTERN = /^ci-fix: (.+) missed its scheduled run$/;

/**
 * Pure: extracts the workflow name a missed-run issue was filed for, from
 * its title. Deliberately a separate pattern/function from
 * `extractWorkflowNameFromIssueTitle` — a missed-run finding and a
 * failing-streak finding for the same workflow must dedupe independently,
 * never against each other's ledger entry.
 */
export function extractWorkflowNameFromMissedRunTitle(issue) {
  const match = MISSED_RUN_TITLE_PATTERN.exec(issue?.title ?? "");
  return match ? match[1] : null;
}

/** Pure: builds the issue body for a missed-run (overdue) finding. */
export function buildMissedRunBody({ workflowPath, lastRunAt, ageHours, periodDays }) {
  const lastRunLine = lastRunAt
    ? `**Last observed run:** ${lastRunAt} (${ageHours}h ago).`
    : "**Last observed run:** none found in the queried window.";

  return `\`${workflowPath}\` has not run within its expected ~${periodDays}-day schedule.

${lastRunLine}

**Action Required:** confirm whether GitHub dropped the scheduled run under load (see .claude/rules/gotchas.md § Metrics / staleness detection) or the workflow's trigger/cron configuration is broken, then re-dispatch or fix as needed.`;
}

/**
 * Orchestrates the missed-run (recency) check across scheduled workflows,
 * independent of `runScheduledWorkflowHealthCheck` above. For each workflow:
 * derive its last observed run and expected period, classify recency, and on
 * `overdue` file (or dedupe against) one `ci-fix` issue via the shared
 * `fileIssue()` seam, under a title distinct from — and never matched
 * against — the failing-streak title pattern.
 *
 * `never-ran` and `undeterminable` are reported but never filed — the same
 * restraint `insufficient-history` gets in the sibling check: neither is
 * evidence of a defect on its own (a brand-new workflow, or one with a
 * schedule shape this module can't confidently parse), and filing on it
 * would be exactly the guess `classifyRunRecency`/`estimateCronPeriodDays`
 * refuse to make.
 *
 * @param {{
 *   workflows: Array<{name: string, path: string, file: string}>,
 *   getRuns: (workflowRef: string) => Array<{createdAt?: string}>,
 *   getPeriodDays: (workflowFile: string) => number|null,
 *   nowMs?: number,
 *   toleranceHours?: number,
 *   getWorkflowModifiedAt?: (workflowPath: string) => string|undefined,
 *   searchCiFixIssues?: () => Array<{number: number, title: string}>,
 *   getIssueState?: (issueNumber: number) => "open"|"closed"|"missing",
 *   createIssue: (title: string, body: string, labels: string[]) => number,
 *   reopenIssue?: (issueNumber: number) => void,
 *   log?: (msg: string) => void,
 * }} deps
 * @returns {Array<{workflow: string, status: string, action?: string, issueNumber?: number}>}
 */
export function runScheduledWorkflowRecencyCheck({
  workflows,
  getRuns,
  getPeriodDays,
  nowMs = Date.now(),
  toleranceHours = DEFAULT_OVERDUE_TOLERANCE_HOURS,
  getWorkflowModifiedAt = () => undefined,
  searchCiFixIssues = () => [],
  getIssueState = () => "missing",
  createIssue,
  reopenIssue = () => {},
  log = () => {},
}) {
  return workflows.map((workflow) => {
    const runs = getRuns(runLookupRef(workflow)) ?? [];
    const lastRunAt = runs[0]?.createdAt ?? null;
    const periodDays = getPeriodDays(workflow.file);
    const workflowModifiedAt = getWorkflowModifiedAt(workflow.path);
    const recency = classifyRunRecency({
      lastRunAt,
      periodDays,
      nowMs,
      toleranceHours,
      workflowModifiedAt,
    });

    if (recency.status === "awaiting-rerun") {
      // Logged, not silent — same convention as the streak checker's own
      // awaiting-rerun branch: a suppression nobody can see is how #4287/
      // #4290 became believable in the first place.
      log(
        `${workflow.name}: last scheduled run was ${recency.ageHours}h ago, but the workflow file changed more recently than one full budget window ago (${workflowModifiedAt}) — its new schedule hasn't had a chance to fire yet, not filing.`
      );
      return { workflow: workflow.name, status: recency.status };
    }

    if (recency.status !== "overdue") {
      return { workflow: workflow.name, status: recency.status };
    }

    const title = buildMissedRunTitle(workflow.name);
    const body = buildMissedRunBody({
      workflowPath: workflow.path,
      lastRunAt,
      ageHours: recency.ageHours,
      periodDays,
    });
    const labels = ["ci-fix", COORDINATION_LABELS.READY];

    // A failed search fails open: it must not swallow a genuine overdue finding.
    const result = fileIssueBySearch(
      { title, body, labels, dedupeKey: workflow.name },
      {
        search: searchCiFixIssues,
        match: (issue) => extractWorkflowNameFromMissedRunTitle(issue) === workflow.name,
        onSearchError: (err) =>
          log(`search for a prior missed-run issue failed, proceeding as no-match: ${err.message}`),
      },
      { getIssueState, createIssue, reopenIssue }
    );

    log(
      result.action === "skipped-error"
        ? `Could not read state of issue #${result.issueNumber} for ${workflow.name}'s missed run — not filing.`
        : result.action === "skip"
          ? `Issue #${result.issueNumber} already tracks ${workflow.name}'s missed run — skipping.`
          : result.action === "reopen"
            ? `Reopened issue #${result.issueNumber} for ${workflow.name}'s missed run.`
            : `Created issue #${result.issueNumber} for ${workflow.name}'s missed run.`
    );

    return {
      workflow: workflow.name,
      status: recency.status,
      action: result.action,
      issueNumber: result.issueNumber,
    };
  });
}

/** Pure: builds the deterministic ci-fix issue title so re-runs dedupe by title match. */
export function buildScheduledFailureTitle(workflowName, streak) {
  return `ci-fix: ${workflowName} has failed ${streak} consecutive scheduled runs`;
}

/**
 * Pure: same as `buildScheduledFailureTitle`, but for a deploy workflow
 * flagged from non-`schedule` events — never claims "scheduled runs" for a
 * streak that was actually `push`/`workflow_run` (#5343 criterion 4).
 */
export function buildDeployFailureTitle(workflowName, streak) {
  return `ci-fix: ${workflowName} has failed ${streak} consecutive runs`;
}

const SCHEDULED_FAILURE_TITLE_PATTERN = /^ci-fix: (.+) has failed \d+ consecutive scheduled runs$/;
const DEPLOY_FAILURE_TITLE_PATTERN = /^ci-fix: (.+) has failed \d+ consecutive runs$/;

/** Pure: extracts the workflow name an issue was filed for, from its title. */
export function extractWorkflowNameFromIssueTitle(issue) {
  const title = issue?.title ?? "";
  const scheduledMatch = SCHEDULED_FAILURE_TITLE_PATTERN.exec(title);
  if (scheduledMatch) return scheduledMatch[1];
  const deployMatch = DEPLOY_FAILURE_TITLE_PATTERN.exec(title);
  return deployMatch ? deployMatch[1] : null;
}

/**
 * Pure: builds the issue body naming the workflow path, streak length, and
 * failing run URLs. `kind` (default `"scheduled"`) picks the wording so a
 * deploy-workflow finding never claims "scheduled runs" for a streak that
 * was actually `push`/`workflow_run` (#5343 criterion 4).
 */
export function buildScheduledFailureBody({
  workflowPath,
  streak,
  runs,
  workflowModifiedAt,
  kind = "scheduled",
  cancelledCountsAsFailure = false,
}) {
  const runLines = (runs ?? [])
    .map((run) => `- ${run.url ?? "(no url)"}${run.createdAt ? ` (${run.createdAt})` : ""}`)
    .join("\n");

  // Surfaced so a human triaging this can see the fix-vs-failure ordering
  // without re-deriving it from git (#4291).
  const modifiedLine = workflowModifiedAt
    ? `\n**Workflow file last changed:** ${workflowModifiedAt} — at least one failing run above postdates it.\n`
    : "";

  const runsNoun =
    kind === "main-push"
      ? "consecutive `main` push runs"
      : kind === "deploy"
        ? "consecutive runs"
        : "consecutive scheduled runs";
  const workflowNoun = kind === "scheduled" ? "scheduled workflow" : "workflow";
  const streakRule = cancelledCountsAsFailure
    ? "For this workflow `cancelled` runs (job timeouts) count toward this streak; `skipped` runs are excluded"
    : "Runs with conclusion `cancelled` or `skipped` are excluded from this streak";

  return `\`${workflowPath}\` has failed its last ${streak} ${runsNoun}.
${modifiedLine}
### Failing runs
${runLines}

**Action Required:** investigate why this ${workflowNoun} is failing and fix the root cause. ${streakRule} — see .claude/rules/gotchas.md.`;
}

/** Pure: `buildScheduledFailureBody` with `kind: "deploy"` wording. */
export function buildDeployFailureBody(args) {
  return buildScheduledFailureBody({ ...args, kind: "deploy" });
}

/**
 * Orchestrates the health check across all scheduled workflows, with
 * injected GitHub operations (testable without the network). For each
 * workflow: classify its health, and on `failing-streak`, file (or dedupe
 * against) one `ci-fix` issue via the shared `fileIssue()` seam.
 *
 * @param {{
 *   workflows: Array<{name: string, path: string, kind?: "scheduled"|"deploy"|"main-push"}>,
 *   getRuns: (workflowRef: string) => Array<{conclusion?: string|null}>,
 *   threshold?: number,
 *   searchCiFixIssues?: () => Array<{number: number, title: string}>,
 *   getIssueState?: (issueNumber: number) => "open"|"closed"|"missing",
 *   createIssue: (title: string, body: string, labels: string[]) => number,
 *   reopenIssue?: (issueNumber: number) => void,
 *   log?: (msg: string) => void,
 * }} deps
 * @returns {Array<{workflow: string, status: string, action?: string, issueNumber?: number}>}
 */
export function runScheduledWorkflowHealthCheck({
  workflows,
  getRuns,
  threshold = DEFAULT_THRESHOLD,
  searchCiFixIssues = () => [],
  getIssueState = () => "missing",
  createIssue,
  reopenIssue = () => {},
  log = () => {},
  getWorkflowModifiedAt = () => undefined,
  getPeriodDays = () => null,
  getLatestSuccessAt = () => undefined,
}) {
  return workflows.map((workflow) => {
    const runs = getRuns(runLookupRef(workflow));
    // Only scheduled workflows have a cadence; deploy/main-push keep `threshold`.
    const workflowThreshold =
      (workflow.kind ?? "scheduled") === "scheduled" && workflow.file
        ? cadenceFailureThreshold(getPeriodDays(workflow.file), threshold)
        : threshold;
    const workflowModifiedAt = getWorkflowModifiedAt(workflow.path);
    const cancelledCountsAsFailure = CANCELLED_IS_FAILURE_WORKFLOW_FILES.some((file) =>
      workflow.path?.endsWith(`/${file}`)
    );
    const health = classifyScheduledWorkflowHealth({
      runs,
      threshold: workflowThreshold,
      workflowModifiedAt,
      cancelledCountsAsFailure,
    });

    if (health.status === "awaiting-rerun") {
      // Deliberately logged rather than silent: this is a suppressed
      // detection, and a suppression nobody can see is how the original
      // false positives (#4287/#4290) became believable in the first place.
      log(
        `${workflow.name}: ${health.streak} failing run(s), all predating the workflow's last change (${workflowModifiedAt}) — awaiting a post-change run, not filing.`
      );
      return { workflow: workflow.name, status: health.status };
    }

    if (health.status !== "failing-streak") {
      return { workflow: workflow.name, status: health.status };
    }

    // Asked for only now, so the extra fetch is paid once per workflow that
    // would otherwise be filed, not once per workflow checked.
    const latestSuccessAt = getLatestSuccessAt(runLookupRef(workflow));
    if (successPostdatesFailures(health.failingRuns, latestSuccessAt)) {
      // Logged for the same reason as the `awaiting-rerun` branch above: a
      // suppression nobody can see is how #4287/#4290 became believable.
      log(
        `${workflow.name}: ${health.streak} failing run(s), but a run succeeded after all of them (${latestSuccessAt}) — already recovered, not filing.`
      );
      return { workflow: workflow.name, status: "recovered" };
    }

    // `kind` defaults to "scheduled" so callers that never set it (every
    // pre-#5343 call site, and every existing test) keep the exact prior
    // title/body wording — only deploy-workflow callers opt into "deploy".
    const kind = workflow.kind ?? "scheduled";
    const title =
      kind !== "scheduled"
        ? buildDeployFailureTitle(workflow.name, health.streak)
        : buildScheduledFailureTitle(workflow.name, health.streak);
    const body = buildScheduledFailureBody({
      workflowPath: workflow.path,
      streak: health.streak,
      runs: health.failingRuns,
      workflowModifiedAt,
      kind,
      cancelledCountsAsFailure,
    });
    const labels = ["ci-fix", COORDINATION_LABELS.READY];

    // A failed search fails open: it must not swallow a genuine failing streak.
    const result = fileIssueBySearch(
      { title, body, labels, dedupeKey: workflow.name },
      {
        search: searchCiFixIssues,
        match: (issue) => extractWorkflowNameFromIssueTitle(issue) === workflow.name,
        onSearchError: (err) =>
          log(
            `search for a prior scheduled-failure issue failed, proceeding as no-match: ${err.message}`
          ),
      },
      { getIssueState, createIssue, reopenIssue }
    );

    log(
      result.action === "skipped-error"
        ? `Could not read state of issue #${result.issueNumber} for ${workflow.name}'s failing streak — not filing.`
        : result.action === "skip"
          ? `Issue #${result.issueNumber} already tracks ${workflow.name}'s failing streak — skipping.`
          : result.action === "reopen"
            ? `Reopened issue #${result.issueNumber} for ${workflow.name}'s failing streak.`
            : `Created issue #${result.issueNumber} for ${workflow.name}'s failing streak.`
    );

    return {
      workflow: workflow.name,
      status: health.status,
      action: result.action,
      issueNumber: result.issueNumber,
    };
  });
}

/**
 * ## Failure-rate axis (#8066)
 *
 * `classifyScheduledWorkflowHealth()` above only ever asks "are the last
 * `threshold` runs all failures?" — a workflow that flaps (red, red, green,
 * red, red, red, green, ...) almost never presents a uniform window at the
 * exact moment the daily detector samples, so it reads `healthy` no matter
 * how red it actually is. `apps-visual.yml` sat 56% red on `main` for a week
 * (87/156 runs) with zero issues filed this way. This is the structural
 * sibling of #5815 (recency): the streak axis cannot see a workflow that
 * never settles into a streak, exactly as it cannot see one that never ran.
 * Kept fully separate from the streak machinery above: distinct status
 * enum, distinct title pattern, distinct dedupe key namespace, and a
 * separate orchestrator so neither can be conflated with the other.
 */

/** Minimum usable (non-excluded) runs required before a rate can be trusted. */
export const DEFAULT_FLAPPING_MIN_SAMPLE = 20;

/** Failure-rate percentage, at or above which a workflow is "flapping". */
export const DEFAULT_FLAPPING_RATE_PCT = 40;

/**
 * Pure, network-free: classifies a workflow's health from the *failure
 * rate* over a (typically wide) sample of its runs, independent of whether
 * the most recent runs form a streak. Runs with conclusion `cancelled` or
 * `skipped` are excluded from the denominator entirely (#4538/#4685), same
 * as the streak classifier above. A run with no usable `conclusion` at all
 * (missing/undefined/empty) is also excluded rather than guessed at — it is
 * neither a success nor a failure this classifier can count.
 *
 * Fails closed to `insufficient-sample` — never `healthy` — on an empty run
 * list or a usable sample below `minSample`: a noisy detection is
 * recoverable, a silently suppressed one is not (same convention as
 * `insufficient-history` above and `classifyRunRecency`'s
 * `undeterminable`).
 *
 * `recovered` means the whole sample is at or above `ratePct` but its newest
 * `minSample` usable runs are not.
 *
 * `workflowModifiedAt` (optional, ISO-8601) is the same fix-vs-failure
 * ordering guard `classifyScheduledWorkflowHealth`'s `allFailuresPrecede`
 * and `classifyRunRecency` already apply (#4287/#4290, #12328) — this axis
 * is the doc comment above's own "structural sibling of #5815" and had gone
 * without it (#8066): a workflow fixed by a file edit keeps its pre-fix
 * failures in the newest-`minSample` window until that many fresh runs
 * accumulate, which can otherwise file a flapping issue the run right after
 * the fix landed. `awaiting-rerun` only replaces `flapping`, never
 * `healthy`/`recovered`/`insufficient-sample`, and only when every FAILURE
 * in the newest window predates the change — one post-fix failure still
 * reports `flapping`.
 *
 * @param {{runs: Array<{conclusion?: string|null, createdAt?: string}>, minSample?: number, ratePct?: number, workflowModifiedAt?: string}} args
 * @returns {{status: "healthy"|"flapping"|"recovered"|"awaiting-rerun"|"insufficient-sample", failureRatePct: number|null, sample: number, failureCount: number}}
 */
export function classifyFailureRate({
  runs,
  minSample = DEFAULT_FLAPPING_MIN_SAMPLE,
  ratePct = DEFAULT_FLAPPING_RATE_PCT,
  workflowModifiedAt,
}) {
  const effectiveMinSample =
    Number.isInteger(minSample) && minSample > 0 ? minSample : DEFAULT_FLAPPING_MIN_SAMPLE;
  const effectiveRatePct =
    Number.isFinite(ratePct) && ratePct > 0 ? ratePct : DEFAULT_FLAPPING_RATE_PCT;

  const usable = (runs ?? []).filter(
    (run) => !EXCLUDED_CONCLUSIONS.has(run?.conclusion) && Boolean(run?.conclusion)
  );

  if (usable.length < effectiveMinSample) {
    return {
      status: "insufficient-sample",
      failureRatePct: null,
      sample: usable.length,
      failureCount: 0,
    };
  }

  const countFailures = (list) => list.filter((run) => run.conclusion === "failure").length;
  const toPct = (list) => Math.round((countFailures(list) / list.length) * 1000) / 10;
  const failureRatePct = toPct(usable);
  // Runs are newest first. The full window has no age limit, so a fixed
  // workflow keeps its old red block for days; the newest `minSample` runs
  // must still be at the rate, or a closed issue is reopened daily (#11109).
  const newestWindow = usable.slice(0, effectiveMinSample);
  const isRecent = toPct(newestWindow) >= effectiveRatePct;
  const isAboveRate = failureRatePct >= effectiveRatePct;

  const status = !isAboveRate
    ? "healthy"
    : !isRecent
      ? "recovered"
      : allFailuresPrecede(
            newestWindow.filter((run) => run.conclusion === "failure"),
            workflowModifiedAt
          )
        ? "awaiting-rerun"
        : "flapping";

  return {
    status,
    failureRatePct,
    sample: usable.length,
    failureCount: countFailures(usable),
  };
}

/**
 * Pure: same as `mainPushRunArgs`, but for the failure-rate arm, which needs
 * a wider sample than the streak arm's fetch to make a rate
 * meaningful (apps-visual.yml's real episode spans 156 runs over a week).
 */
export function mainPushRateRunArgs(workflowRef, minSample) {
  return [
    "--workflow",
    workflowRef,
    "--branch",
    "main",
    "--event",
    "push",
    "--limit",
    String(minSample * 5),
    "--json",
    "conclusion,url,createdAt",
  ];
}

/**
 * Pure: builds the deterministic flapping-rate ci-fix title so re-runs
 * dedupe by title match. Deliberately worded "is flapping at N% failures" —
 * never "has failed N consecutive runs" — so the title stays honest about
 * what was actually detected, and so it can never be confused with (or
 * dedupe against) a streak-filed issue for the same workflow.
 */
export function buildFlappingFailureTitle(workflowName, failureRatePct) {
  return `ci-fix: ${workflowName} is flapping at ${failureRatePct}% failures`;
}

const FLAPPING_FAILURE_TITLE_PATTERN = /^ci-fix: (.+) is flapping at [\d.]+% failures$/;

/**
 * Pure: extracts the workflow name a flapping-rate issue was filed for, from
 * its title. Deliberately a separate pattern/function from
 * `extractWorkflowNameFromIssueTitle` and
 * `extractWorkflowNameFromMissedRunTitle` — each finding kind must dedupe
 * independently, never against another kind's ledger entry.
 */
export function extractWorkflowNameFromFlappingTitle(issue) {
  const match = FLAPPING_FAILURE_TITLE_PATTERN.exec(issue?.title ?? "");
  return match ? match[1] : null;
}

/** Pure: builds the issue body for a flapping-rate finding. */
export function buildFlappingFailureBody({ workflowPath, failureRatePct, sample, failureCount }) {
  return `\`${workflowPath}\` has failed ${failureCount} of its last ${sample} sampled runs — a ${failureRatePct}% failure rate.

This workflow never presented a long enough consecutive-failure streak to trip the streak detector, but is red often enough that it should not be reported healthy.

**Action Required:** investigate why this workflow fails so often and fix the root cause. Runs with conclusion \`cancelled\` or \`skipped\` are excluded from this rate — see .claude/rules/gotchas.md.`;
}

/**
 * Orchestrates the failure-rate check across a set of workflows, with
 * injected GitHub operations (testable without the network). For each
 * workflow: classify its failure rate, and on `flapping`, file (or dedupe
 * against) one `ci-fix` issue via the shared `fileIssue()` seam — kept
 * fully independent of `runScheduledWorkflowHealthCheck`'s streak-based
 * decision for the same workflow.
 *
 * @param {{
 *   workflows: Array<{name: string, path: string}>,
 *   getRuns: (workflowRef: string) => Array<{conclusion?: string|null}>,
 *   minSample?: number,
 *   ratePct?: number,
 *   searchCiFixIssues?: () => Array<{number: number, title: string}>,
 *   getIssueState?: (issueNumber: number) => "open"|"closed"|"missing",
 *   createIssue: (title: string, body: string, labels: string[]) => number,
 *   reopenIssue?: (issueNumber: number) => void,
 *   log?: (msg: string) => void,
 *   getWorkflowModifiedAt?: (workflowPath: string) => string|undefined,
 * }} deps
 * @returns {Array<{workflow: string, status: string, action?: string, issueNumber?: number}>}
 */
export function runWorkflowFailureRateCheck({
  workflows,
  getRuns,
  minSample = DEFAULT_FLAPPING_MIN_SAMPLE,
  ratePct = DEFAULT_FLAPPING_RATE_PCT,
  searchCiFixIssues = () => [],
  getIssueState = () => "missing",
  createIssue,
  reopenIssue = () => {},
  log = () => {},
  getWorkflowModifiedAt = () => undefined,
}) {
  return workflows.map((workflow) => {
    const runs = getRuns(runLookupRef(workflow));
    const workflowModifiedAt = getWorkflowModifiedAt(workflow.path);
    const rate = classifyFailureRate({ runs, minSample, ratePct, workflowModifiedAt });

    if (rate.status === "recovered") {
      // Logged, not silent: this is a suppressed detection (as `awaiting-rerun`).
      log(
        `${workflow.name}: ${rate.failureRatePct}% failures over ${rate.sample} runs, but the newest runs are below ${ratePct}% — recovered, not filing.`
      );
    }

    if (rate.status === "awaiting-rerun") {
      // Logged, not silent — same convention as the streak/recency axes'
      // own awaiting-rerun branches (#4287/#4290, #12328).
      log(
        `${workflow.name}: ${rate.failureRatePct}% failures over ${rate.sample} runs, all predating the workflow's last change (${workflowModifiedAt}) — awaiting a post-change run, not filing.`
      );
    }

    if (rate.status !== "flapping") {
      return { workflow: workflow.name, status: rate.status };
    }

    const title = buildFlappingFailureTitle(workflow.name, rate.failureRatePct);
    const body = buildFlappingFailureBody({
      workflowPath: workflow.path,
      failureRatePct: rate.failureRatePct,
      sample: rate.sample,
      failureCount: rate.failureCount,
    });
    const labels = ["ci-fix", COORDINATION_LABELS.READY];

    // A failed search fails open: it must not swallow a genuine flapping rate.
    const result = fileIssueBySearch(
      { title, body, labels, dedupeKey: workflow.name },
      {
        search: searchCiFixIssues,
        match: (issue) => extractWorkflowNameFromFlappingTitle(issue) === workflow.name,
        onSearchError: (err) =>
          log(
            `search for a prior flapping-rate issue failed, proceeding as no-match: ${err.message}`
          ),
      },
      { getIssueState, createIssue, reopenIssue }
    );

    log(
      result.action === "skipped-error"
        ? `Could not read state of issue #${result.issueNumber} for ${workflow.name}'s flapping rate — not filing.`
        : result.action === "skip"
          ? `Issue #${result.issueNumber} already tracks ${workflow.name}'s flapping rate — skipping.`
          : result.action === "reopen"
            ? `Reopened issue #${result.issueNumber} for ${workflow.name}'s flapping rate.`
            : `Created issue #${result.issueNumber} for ${workflow.name}'s flapping rate.`
    );

    return {
      workflow: workflow.name,
      status: rate.status,
      action: result.action,
      issueNumber: result.issueNumber,
    };
  });
}

function readFlag(args, name) {
  const idx = args.indexOf(name);
  return idx !== -1 ? args[idx + 1] : null;
}

/**
 * Committer date of the workflow file's most recent commit, ISO-8601.
 *
 * Returns undefined on any failure (not a checkout, path never committed,
 * git unavailable) — the classifier treats that as "cannot compare" and keeps
 * the previous detection behavior rather than suppressing it (#4291).
 *
 * `git log -1 -- <path>` is never trusted in a shallow clone: in a depth-1
 * checkout it reports the single commit it has regardless of whether that
 * commit touched `path`, which makes every workflow's "modified at" resolve
 * to HEAD's date and silently suppresses every genuine failing streak
 * (#4502).
 *
 * Returning undefined there is NOT harmless, though, because undefined makes
 * `allFailuresPrecede()` fail open and the `awaiting-rerun` guard is then
 * structurally dead: not only in CI (whose checkout step does fetch full
 * history) but in every cloud routine session, where the checkout is shallow
 * by construction and nothing can change that. That is how #10130 was filed
 * as a `ci-fix` / `ready` streak for `changelog.yml` whose single failing run
 * (2026-11-01T15:57Z) predates its own fix commit b0f7f0e
 * (2026-11-02T04:17:01Z) — exactly the false positive #4287/#4290 built the
 * guard to prevent, costing a drain worker on an already-fixed bug.
 *
 * So a shallow clone falls back to the one source that is authoritative
 * without local history: the file's newest commit per the GitHub API. If that
 * cannot answer either (no `gh`, no network, no commits for the path, an
 * unparseable body) the result is still undefined and the detection is still
 * kept — a noisy detection is recoverable, a silently suppressed one is not.
 *
 * @param {string} workflowPath repo-relative path, e.g. `.github/workflows/ci.yml`
 * @param {{exec?: typeof execFileSync}} [deps]
 * @returns {string|undefined}
 */
export function resolveWorkflowModifiedAt(workflowPath, { exec = execFileSync } = {}) {
  try {
    const shallow = exec("git", ["rev-parse", "--is-shallow-repository"], {
      cwd: ROOT,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();

    if (shallow !== "true") {
      const out = exec("git", ["log", "-1", "--format=%cI", "--", workflowPath], {
        cwd: ROOT,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      return out.length > 0 ? out : undefined;
    }
  } catch {
    // git is unusable (absent, not a repo, failed) — the API may still answer.
  }

  return resolveWorkflowModifiedAtViaApi(workflowPath, { exec });
}

/**
 * The newest commit date for `workflowPath` per the GitHub API — the fallback
 * used when local history cannot answer (see `resolveWorkflowModifiedAt`).
 *
 * `{owner}/{repo}` placeholders are resolved by `gh` itself from the checkout's
 * remote, so this needs no repo-resolution of its own. The body is parsed here
 * rather than with `--jq` so a malformed response is a caught parse error, not
 * a silently empty string.
 *
 * Every failure mode returns undefined, which keeps the caller's detection
 * rather than suppressing it.
 *
 * @param {string} workflowPath
 * @param {{exec?: typeof execFileSync}} [deps]
 * @returns {string|undefined}
 */
export function resolveWorkflowModifiedAtViaApi(workflowPath, { exec = execFileSync } = {}) {
  try {
    const raw = exec(
      "gh",
      ["api", `repos/{owner}/{repo}/commits?path=${workflowPath}&per_page=1`],
      { cwd: ROOT, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }
    );
    const commits = JSON.parse(raw);
    if (!Array.isArray(commits) || commits.length === 0) return undefined;

    const date = commits[0]?.commit?.committer?.date;
    return typeof date === "string" && date.length > 0 ? date : undefined;
  } catch {
    return undefined;
  }
}

function main() {
  const args = process.argv.slice(2);
  const thresholdArg = readFlag(args, "--threshold");
  const threshold = thresholdArg ? Number(thresholdArg) : DEFAULT_THRESHOLD;

  const workflowsDir = join(ROOT, ".github", "workflows");
  const scheduledWorkflows = findScheduledWorkflows(workflowsDir);
  const deployWorkflows = findDeployWorkflows(workflowsDir);
  const mainPushWorkflows = findMainPushWorkflows(workflowsDir);

  // Diagnostic/progress output goes to stderr; the final stdout write below
  // is this script's actual product (a machine-readable JSON summary),
  // mirroring revert-watchdog.mjs's checkBaseline() convention.
  console.error(
    `Checking ${scheduledWorkflows.length} scheduled + ${deployWorkflows.length} deploy + ${mainPushWorkflows.length} main-push workflow(s) (threshold=${threshold}).`
  );

  const ghClient = createGhClient();

  // Resolved once per workflow path, not once per orchestrator: all three
  // (scheduled, deploy, main-push) ask for every workflow before classifying
  // it, and in a shallow checkout each miss is a network round-trip. Same
  // reason as `scheduledRunsCache` below.
  const modifiedAtCache = new Map();
  const getWorkflowModifiedAtCached = (workflowPath) => {
    if (!modifiedAtCache.has(workflowPath)) {
      modifiedAtCache.set(workflowPath, resolveWorkflowModifiedAt(workflowPath));
    }
    return modifiedAtCache.get(workflowPath);
  };

  const commonDeps = {
    threshold,
    searchCiFixIssues: () =>
      ghClient.issue.list(["--label", "ci-fix", "--state", "all", "--json", "number,title"]),
    ...ghIssueDeps(ghClient),
    log: (msg) => console.error(msg),
    getWorkflowModifiedAt: getWorkflowModifiedAtCached,
  };

  // Memoized so the recency check below can reuse the exact same fetch
  // rather than issuing a second `gh` call per scheduled workflow (#5815) —
  // `runs[0]` (newest-first) is also this script's only signal for "when did
  // this workflow last run at all", regardless of pass/fail.
  const scheduledRunsCache = new Map();
  const getScheduledRuns = (file) => {
    if (!scheduledRunsCache.has(file)) {
      scheduledRunsCache.set(
        file,
        ghClient.workflow.runs([
          "--workflow",
          file,
          "--event",
          "schedule",
          "--limit",
          String(threshold + 5),
          "--json",
          "conclusion,url,createdAt",
        ])
      );
    }
    return scheduledRunsCache.get(file);
  };

  // Fetched across events so a manual `workflow_dispatch` re-run verifying a
  // fix is visible, then narrowed to the events that re-run the same work.
  //
  // Only the scheduled arm is wired. The deploy arm has no `--event` filter at
  // all, so any newer success already sits inside its streak window. The
  // main-push arm does filter (`--event push`), and is deliberately left
  // alone: its window is already push runs, which are what re-run a workflow
  // triggered by a push to `main`. (6 of its 9 push arms are also `paths:`
  // filtered — all but `adr-check.yml`, `post-merge.yml` and `secret-scan.yml`,
  // whose push arms match every push — so "a fix to main re-runs it" does not
  // hold in general: a reason to leave that arm's behaviour unchanged here,
  // not to extend it.)
  const getLatestScheduledSuccessAt = (file) =>
    newestRemediatingSuccessAt(ghClient.workflow.runs(latestSuccessRunArgs(file, threshold)));

  const scheduledResults = runScheduledWorkflowHealthCheck({
    ...commonDeps,
    workflows: scheduledWorkflows,
    getRuns: getScheduledRuns,
    getLatestSuccessAt: getLatestScheduledSuccessAt,
    getPeriodDays: (file) =>
      resolveWorkflowPeriodDays(file, { workflowsDir, estimate: estimateFailureCadenceDays }),
  });

  const recencyResults = runScheduledWorkflowRecencyCheck({
    workflows: scheduledWorkflows,
    getRuns: getScheduledRuns,
    getPeriodDays: (file) => resolveWorkflowPeriodDays(file, { workflowsDir }),
    getWorkflowModifiedAt: getWorkflowModifiedAtCached,
    searchCiFixIssues: commonDeps.searchCiFixIssues,
    getIssueState: commonDeps.getIssueState,
    createIssue: commonDeps.createIssue,
    reopenIssue: commonDeps.reopenIssue,
    log: commonDeps.log,
  });

  // No `--event` filter here: deploy workflows trigger on push/workflow_run/
  // workflow_dispatch, never schedule (#5343) — the whole point is to
  // evaluate them regardless of which event produced the run.
  const deployResults = runScheduledWorkflowHealthCheck({
    ...commonDeps,
    workflows: deployWorkflows.map((w) => ({ ...w, kind: "deploy" })),
    getRuns: (file) =>
      ghClient.workflow.runs([
        "--workflow",
        file,
        "--limit",
        String(threshold + 5),
        "--json",
        "conclusion,url,createdAt",
      ]),
  });

  // Advisory workflows on main (#6955): `--branch main --event push` only.
  const mainPushResults = runScheduledWorkflowHealthCheck({
    ...commonDeps,
    workflows: mainPushWorkflows.map((w) => ({ ...w, kind: "main-push" })),
    getRuns: (file) => ghClient.workflow.runs(mainPushRunArgs(file, threshold)),
  });

  const results = [...scheduledResults, ...deployResults, ...mainPushResults];

  // Failure-rate axis (#8066), main-push arm only: apps-visual.yml's 56%
  // red week is the measured case this axis exists for, and
  // mainPushRateRunArgs already fetches a wide-enough sample. A workflow
  // can be both `failing-streak` AND `flapping` at once — this is a fully
  // independent orchestrator/result set, never merged into `results`.
  const rateResults = runWorkflowFailureRateCheck({
    ...commonDeps,
    workflows: mainPushWorkflows,
    getRuns: (file) =>
      ghClient.workflow.runs(mainPushRateRunArgs(file, DEFAULT_FLAPPING_MIN_SAMPLE)),
  });

  const failing = results.filter((r) => r.status === "failing-streak");
  if (failing.length > 0) {
    // Each workflow has its own cadence-scaled threshold (#9244), so name none here.
    console.error(`${failing.length} workflow(s) reached their consecutive-failure threshold.`);
  }

  const overdue = recencyResults.filter((r) => r.status === "overdue");
  if (overdue.length > 0) {
    console.error(`${overdue.length} workflow(s) missed a scheduled run.`);
  }

  const flapping = rateResults.filter((r) => r.status === "flapping");
  if (flapping.length > 0) {
    console.error(`${flapping.length} workflow(s) flapping at a high failure rate.`);
  }

  // Separate top-level keys, not merged into `results`: `results` entries
  // use the failing-streak status enum
  // (healthy/failing-streak/insufficient-history/awaiting-rerun/recovered),
  // `recency` entries a disjoint one
  // (fresh/overdue/never-ran/undeterminable), and `rate` entries its own
  // (healthy/flapping/recovered/insufficient-sample) — keeping them apart prevents any
  // consumer from accidentally treating one status set as another. `healthy`
  // and `recovered` appear in two of the three with the same meaning, which is
  // why the keys stay separate rather than the names being made unique.
  process.stdout.write(
    `${JSON.stringify({ results, recency: recencyResults, rate: rateResults }, null, 2)}\n`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
