#!/usr/bin/env node

/**
 * rescue-automation-prs.mjs — scheduled follow-up pass for automation/* PRs
 * that fall behind `main` after creation (#3966).
 *
 * drift-fix.yml, acmm-regression.yml, docs-audit.yml and
 * shipped-features-snapshot.yml each open a PR from an `automation/*` branch, dispatch
 * CI on it, and now enable auto-merge directly right after creating the PR.
 * That direct enable exists because the workflow that would normally do it —
 * the merge enqueuer's auto-merge job — never runs on these PRs: its `pull_request_target` arm
 * trigger parks at `action_required` for the same reason `ci.yml`'s do
 * (gotcha #3684), so it never reaches its own `gh pr merge --auto` call. (It
 * had a `check_suite` trigger too, which parked the same way; removed in
 * #10009 as a duplicate of `workflow_run: [CI]`.)
 *
 * A same-run enable is not enough on its own, though: `main` is `strict`, so
 * a PR that falls behind hours later — once a sibling PR merges — will not
 * auto-merge until its branch is brought up to date, and nothing in the
 * producing workflow runs again later in the day to do that. This script is
 * that later pass, invoked on a schedule by
 * `.github/workflows/merge-queue.yml` (rescue job, #13628): find open `automation/*` PRs
 * carrying the `auto-merge` label that GitHub reports as `BEHIND`, update
 * their branch, and re-dispatch CI on the resulting new head SHA — the
 * update-branch merge commit is itself pushed by automation, so its own
 * `pull_request` run would park at `action_required` exactly like the PR's
 * original commit did (see `check-ci-dispatch.mjs` for the general dispatch
 * requirement every PR-opening workflow must satisfy).
 *
 * `auto-qa-tune.yml` deliberately opens its PR without the `auto-merge`
 * label (it touches `.github/` and needs a human merge — see its own
 * workflow comment); `selectPrsToRescue`'s label filter excludes it for
 * free, no separate carve-out needed.
 *
 * Conductor PRs (`conductor/*`) take a separate pass (`runConductorPass`).
 * GitHub reports a content conflict as `mergeStateStatus` `DIRTY`. A DIRTY
 * conductor PR gets one comment and is not resolved. A clean BEHIND conductor
 * PR is update-branched and CI is re-dispatched. Auto-merge stays off:
 * conductor standing_consent is off, so this pass never calls
 * `gh pr merge --auto`. `gh pr update-branch` does not re-run `pnpm regen`
 * and can drift llms.txt; the clean update still runs, and the conflict
 * comment says so.
 *
 * #3982: `update-branch`'s merge commit is itself GITHUB_TOKEN/AUTOMATION_PAT
 * -authored, so its own `pull_request` synchronize run parks at
 * `action_required` (#3684) exactly like the PR's original commit did — the
 * re-dispatched CI run's CI Gate check never appears without re-approving
 * it. `runRescue` now also calls `approveRuns` after `updateBranch` (see
 * `scripts/approve-automation-runs.mjs`) for that reason, and its CLI
 * `ensureAutoMerge` callback is routed through
 * `merge-queue-eligibility.mjs`'s `isAutomationMergeAllowed` instead of
 * calling `gh pr merge --auto` unconditionally — closing the "not yet
 * reconciled" bypass flagged in #3972 review.
 *
 * Agent-authored PRs (`agent-authored` label) take a third pass
 * (`runGateMissingPass`). A PR pushed from a cloud session is
 * GITHUB_TOKEN-authored, so `ci.yml` never fires (anti-recursion) and
 * `CI Gate` never appears (`gate-missing`, #8011, #8157, #9758). Cloud
 * routines lack `actions: write`, so this pass dispatches `ci.yml` for them,
 * once per head SHA, and leaves one marker comment. The classification is
 * `ci-gate-status.mjs`'s `evaluatePr`, so a dispatched run that already
 * reported (`CI Gate` commit status, #4025, or a check-run visible only on
 * the head SHA, #4023) is never read as `gate-missing` again.
 *
 * Design: selection is a pure function (`selectPrsToRescue`), unit-tested
 * without the network (`scripts/__tests__/rescue-automation-prs.test.mjs`).
 * The GitHub mutations live behind injected callbacks in `runRescue`; the
 * CLI below wires them to raw `gh` calls (no `@mbe/gh-client` dependency —
 * this script needs no more than `gh pr list`/`update-branch`/`merge` and
 * `gh workflow run`, so it can run with a plain checkout + Node, no
 * `pnpm install` or package build required).
 *
 * Usage:
 *   node scripts/rescue-automation-prs.mjs
 *   node scripts/rescue-automation-prs.mjs --dry-run
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isAutomationMergeAllowed } from "./merge-queue-eligibility.mjs";
import { approvePendingRuns } from "./approve-automation-runs.mjs";
import { AUTOMATION_BRANCH_PREFIX, AUTOMATION_LABEL, hasLabel } from "./lib/automation-pr.mjs";
import { AUTOMATION_MARKER } from "./lib/automation-marker.mjs";
import { evaluatePr } from "./ci-gate-status.mjs";

// Re-exported for existing callers/tests importing these from this module —
// scripts/lib/automation-pr.mjs is the source of truth (extracted to break
// a circular import with approve-automation-runs.mjs; see its doc comment).
export { AUTOMATION_BRANCH_PREFIX, AUTOMATION_LABEL, hasLabel };

/** `gh pr list --json` field set `selectPrsToRescue` needs. */
export const PR_JSON_FIELDS = "number,headRefName,mergeStateStatus,isDraft,labels";

/** Conductor item and batch branches. No auto-merge label is required. */
export const CONDUCTOR_BRANCH_PREFIX = "conductor/";

/** Stable marker so the 30-minute cron comments once on a conflicting PR. */
export const CONFLICT_COMMENT_MARKER = "<!-- conductor-conflict-rescue -->";

/**
 * Body posted once on a DIRTY conductor PR, and on a BEHIND update that
 * races into a conflict. This pass does not resolve the conflict.
 */
export function conductorConflictComment() {
  return [
    CONFLICT_COMMENT_MARKER,
    "This conductor PR conflicts with main. This rescue pass does not resolve the conflict.",
    "If the GitHub issue is already closed, close this PR. Otherwise rebase onto main and drop commits whose changes are already on main.",
    "`gh pr update-branch` does not re-run `pnpm regen` and can drift llms.txt.",
  ].join("\n\n");
}

/**
 * Pure: selects open automation/* PRs that need a branch-update rescue.
 *
 * A PR qualifies when its head branch starts with `automation/`, it carries
 * the `auto-merge` label (so a human-merge-only automation PR is never
 * touched), it is not a draft, and GitHub reports it as `BEHIND` main —
 * `gh pr update-branch` only makes sense for that specific state; a `DIRTY`
 * (conflicted) PR needs a human, not a mechanical rescue.
 *
 * @param {Array<{number:number, headRefName:string, mergeStateStatus?:string, isDraft?:boolean, labels?:Array}>} prs
 * @returns {Array} the subset of prs to rescue (new array; input not mutated)
 */
export function selectPrsToRescue(prs) {
  return (prs ?? []).filter(
    (pr) =>
      typeof pr?.headRefName === "string" &&
      pr.headRefName.startsWith(AUTOMATION_BRANCH_PREFIX) &&
      !pr.isDraft &&
      hasLabel(pr, AUTOMATION_LABEL) &&
      pr.mergeStateStatus === "BEHIND"
  );
}

function isConductorPr(pr) {
  return (
    typeof pr?.headRefName === "string" &&
    pr.headRefName.startsWith(CONDUCTOR_BRANCH_PREFIX) &&
    !pr.isDraft
  );
}

/**
 * Pure: DIRTY conductor PRs that do not already carry the conflict comment.
 * `conflictNoted` is set by `runConductorPass` after reading comment bodies.
 * No `auto-merge` label is required.
 *
 * @param {Array<{headRefName?:string, mergeStateStatus?:string, isDraft?:boolean, conflictNoted?:boolean}>} prs
 * @returns {Array}
 */
export function selectConductorConflictPrs(prs) {
  return (prs ?? []).filter(
    (pr) => isConductorPr(pr) && pr.mergeStateStatus === "DIRTY" && !pr.conflictNoted
  );
}

/**
 * Pure: BEHIND conductor PRs. Clean enough for `gh pr update-branch`.
 * No `auto-merge` label is required, and this selection never enables it.
 *
 * @param {Array<{headRefName?:string, mergeStateStatus?:string, isDraft?:boolean}>} prs
 * @returns {Array}
 */
export function selectConductorBehindPrs(prs) {
  return (prs ?? []).filter((pr) => isConductorPr(pr) && pr.mergeStateStatus === "BEHIND");
}

function commentHasMarker(comment) {
  const text = typeof comment === "string" ? comment : String(comment?.body ?? "");
  return text.includes(CONFLICT_COMMENT_MARKER);
}

function looksLikeConflict(err) {
  const text = String(err?.message ?? err ?? "").toLowerCase();
  return text.includes("conflict") || text.includes("dirty") || text.includes("not mergeable");
}

/**
 * Conductor follow-up. DIRTY PRs get one comment. BEHIND PRs get
 * update-branch plus a CI dispatch, and never auto-merge.
 *
 * A BEHIND update that fails with a conflict-shaped error gets the same
 * comment, once. Any other error is logged and does not stamp the marker,
 * so a transient network failure is not recorded as a conflict.
 *
 * @param {{
 *   listPrs: () => Promise<Array>,
 *   updateBranch: (number:number) => Promise<void>,
 *   dispatchCi: (headRefName:string) => Promise<void>,
 *   comment: (number:number, body:string) => Promise<void>,
 *   commentsFor: (number:number) => Promise<Array>,
 *   dryRun?: boolean,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<{commented:number[], updated:number[]}>}
 */
export async function runConductorPass({
  listPrs,
  updateBranch,
  dispatchCi,
  comment,
  commentsFor,
  dryRun = false,
  log = () => {},
}) {
  const prs = (await listPrs()) ?? [];
  const enriched = [];
  for (const pr of prs) {
    if (!isConductorPr(pr) || pr.mergeStateStatus !== "DIRTY") {
      enriched.push(pr);
      continue;
    }
    try {
      const comments = await commentsFor(pr.number);
      enriched.push({ ...pr, conflictNoted: (comments ?? []).some(commentHasMarker) });
    } catch (err) {
      log(`failed to read comments on #${pr.number} (${pr.headRefName}): ${err.message}`);
    }
  }

  const commented = [];
  const updated = [];
  const body = conductorConflictComment();

  for (const pr of selectConductorConflictPrs(enriched)) {
    if (dryRun) {
      log(`[dry-run] would comment on conflicting #${pr.number} (${pr.headRefName})`);
      commented.push(pr.number);
      continue;
    }
    try {
      await comment(pr.number, body);
      log(`commented on conflicting #${pr.number} (${pr.headRefName})`);
      commented.push(pr.number);
    } catch (err) {
      log(`failed to comment on #${pr.number} (${pr.headRefName}): ${err.message}`);
    }
  }

  for (const pr of selectConductorBehindPrs(enriched)) {
    if (dryRun) {
      log(`[dry-run] would update-branch #${pr.number} (${pr.headRefName})`);
      updated.push(pr.number);
      continue;
    }
    try {
      await updateBranch(pr.number);
      await dispatchCi(pr.headRefName);
      log(`updated #${pr.number} (${pr.headRefName})`);
      updated.push(pr.number);
    } catch (err) {
      if (!looksLikeConflict(err)) {
        log(`failed to update #${pr.number} (${pr.headRefName}): ${err.message}`);
        continue;
      }
      try {
        const comments = await commentsFor(pr.number);
        if ((comments ?? []).some(commentHasMarker)) {
          log(`#${pr.number} already has a conflict comment`);
          continue;
        }
        await comment(pr.number, body);
        log(`commented on #${pr.number} after update-branch conflict`);
        commented.push(pr.number);
      } catch (commentErr) {
        log(`failed to comment on #${pr.number} (${pr.headRefName}): ${commentErr.message}`);
      }
    }
  }

  return { commented, updated };
}

/** Label the drain routine and other agent workers apply to their PRs. */
export const AGENT_AUTHORED_LABEL = "agent-authored";

/** `gh pr list --json` field set `runGateMissingPass` needs. */
export const AGENT_PR_JSON_FIELDS =
  "number,headRefName,headRefOid,isDraft,isCrossRepository,labels,statusCheckRollup";

/** Stable marker so the 30-minute cron comments once per gate-missing PR. */
export const GATE_MISSING_COMMENT_MARKER = "<!-- gate-missing-ci-dispatch -->";

/** Body posted once on an agent PR this pass dispatched CI for. */
export function gateMissingDispatchComment(pr) {
  return [
    GATE_MISSING_COMMENT_MARKER,
    `No \`CI Gate\` was found on head \`${pr.headRefOid}\`, so this rescue pass dispatched \`ci.yml\` on \`${pr.headRefName}\`.`,
    "Pushes from cloud sessions use GITHUB_TOKEN, which never triggers `ci.yml`. CI Gate reports as a commit status when the dispatched run finishes.",
  ].join("\n\n");
}

function isAgentPrCandidate(pr) {
  return (
    typeof pr?.headRefName === "string" &&
    !pr.isDraft &&
    pr.isCrossRepository === false &&
    hasLabel(pr, AGENT_AUTHORED_LABEL)
  );
}

/**
 * Pure: agent-authored PRs whose head SHA classifies `gate-missing` and has
 * no dispatched `ci.yml` run yet. `headShaCheckRuns` and `ciDispatchRuns` are
 * set by `runGateMissingPass`; `null` means the fetch failed, and the PR is
 * skipped (a failed run lookup must never cause a second dispatch).
 *
 * @param {Array<{number:number, headRefName:string, headRefOid:string, isDraft?:boolean, isCrossRepository?:boolean, labels?:Array, statusCheckRollup?:Array, headShaCheckRuns?:Array|null, ciDispatchRuns?:Array|null}>} prs
 * @returns {Array}
 */
export function selectGateMissingAgentPrs(prs) {
  return (prs ?? []).filter(
    (pr) =>
      isAgentPrCandidate(pr) &&
      Array.isArray(pr.ciDispatchRuns) &&
      pr.ciDispatchRuns.length === 0 &&
      evaluatePr(String(pr.number), {
        viewPr: () => pr,
        fetchCheckRuns: () => pr.headShaCheckRuns ?? null,
      }).state === "gate-missing"
  );
}

function hasGateMissingMarker(comment) {
  const text = typeof comment === "string" ? comment : String(comment?.body ?? "");
  return text.includes(GATE_MISSING_COMMENT_MARKER);
}

/**
 * Dispatches `ci.yml` on each gate-missing agent PR, then comments once.
 * Each PR is isolated: one failed fetch or dispatch never aborts the batch.
 *
 * @param {{
 *   listPrs: () => Promise<Array>,
 *   fetchCheckRuns: (sha:string) => Promise<Array|null>,
 *   listCiDispatchRuns: (sha:string) => Promise<Array|null>,
 *   dispatchCi: (headRefName:string) => Promise<void>,
 *   comment: (number:number, body:string) => Promise<void>,
 *   commentsFor: (number:number) => Promise<Array>,
 *   dryRun?: boolean,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<{dispatched:number[]}>}
 */
export async function runGateMissingPass({
  listPrs,
  fetchCheckRuns,
  listCiDispatchRuns,
  dispatchCi,
  comment,
  commentsFor,
  dryRun = false,
  log = () => {},
}) {
  const prs = (await listPrs()) ?? [];
  const enriched = [];
  for (const pr of prs.filter(isAgentPrCandidate)) {
    enriched.push({
      ...pr,
      headShaCheckRuns: await fetchCheckRuns(pr.headRefOid),
      ciDispatchRuns: await listCiDispatchRuns(pr.headRefOid),
    });
  }

  const dispatched = [];
  for (const pr of selectGateMissingAgentPrs(enriched)) {
    if (dryRun) {
      log(`[dry-run] would dispatch ci.yml for gate-missing #${pr.number} (${pr.headRefName})`);
      dispatched.push(pr.number);
      continue;
    }
    try {
      await dispatchCi(pr.headRefName);
      dispatched.push(pr.number);
      log(`dispatched ci.yml for gate-missing #${pr.number} (${pr.headRefName})`);
      const comments = await commentsFor(pr.number);
      if (!(comments ?? []).some(hasGateMissingMarker)) {
        await comment(pr.number, gateMissingDispatchComment(pr));
      }
    } catch (err) {
      log(`failed gate-missing rescue of #${pr.number} (${pr.headRefName}): ${err.message}`);
    }
  }

  return { dispatched };
}

/** Prefix of the risk-tier labels `tier-classifier.yml` applies. */
export const TIER_LABEL_PREFIX = "tier:";

/** `gh pr list --json` field set `runTierLabelPass` needs. */
export const TIER_PR_JSON_FIELDS = "number,isDraft,labels,statusCheckRollup,createdAt";

const IN_FLIGHT_CHECK_STATUSES = new Set([
  "QUEUED",
  "IN_PROGRESS",
  "PENDING",
  "WAITING",
  "REQUESTED",
]);

function isTierClassifierCheck(run) {
  return Boolean(run && (run.workflowName === "tier-classifier" || run.name === "classify"));
}

/**
 * True when the PR already has an in-flight `tier-classifier` / `classify`
 * check run on its head SHA (e.g. the automatic `pull_request_target` run
 * triggered on PR open). Dispatching `workflow_dispatch` while that run is
 * active cancels it via `tier-classifier.yml`'s `cancel-in-progress: true`
 * concurrency group, leaving the PR's `classify` check permanently `CANCELLED`
 * (`mergeStateStatus: UNSTABLE`) and wasting a duplicate runner.
 *
 * Completed failures (`STARTUP_FAILURE`, `FAILURE`, `CANCELLED`, `TIMED_OUT`)
 * return false so the #10950 outage fallback still dispatches immediately.
 *
 * @param {{ statusCheckRollup?: Array<{ name?: string, workflowName?: string, status?: string }> }} pr
 * @returns {boolean}
 */
export function hasInFlightTierClassifier(pr) {
  return (pr?.statusCheckRollup ?? []).some(
    (run) =>
      isTierClassifierCheck(run) &&
      IN_FLIGHT_CHECK_STATUSES.has(String(run.status ?? "").toUpperCase())
  );
}

function hasCompletedTierClassifier(pr) {
  return (pr?.statusCheckRollup ?? []).some(
    (run) => isTierClassifierCheck(run) && String(run.status ?? "").toUpperCase() === "COMPLETED"
  );
}

/**
 * Per-pass dispatch cap.
 *
 * Unlike {@link runGateMissingPass}, this pass has no cross-pass idempotency
 * key: a `workflow_dispatch` run's `pr` input is not exposed by the REST runs
 * list, so there is nothing to match a PR against a dispatch already made.
 * The label landing is therefore the only termination condition, and a PR the
 * classifier cannot label (say, a base branch with no
 * `scripts/tier-escalation.mjs`, which fails the classifier closed by design)
 * is re-dispatched every 30 minutes for as long as it stays open.
 *
 * That trade-off is accepted deliberately, bounded three ways: this cap per
 * pass, `tier-classifier.yml`'s per-PR `concurrency` with
 * `cancel-in-progress`, and its `timeout-minutes: 5`.
 */
export const MAX_TIER_LABEL_DISPATCHES = 10;

/**
 * Minimum PR age before the fallback dispatches `tier-classifier.yml`.
 * Gives native `pull_request_target` (~30-45s) time to finish and apply the
 * `tier:*` label so a scheduled cron tick or fast CI completion does not
 * enter `tier-classifier-<PR>`'s `cancel-in-progress: true` group and cancel
 * it mid-run.
 */
export const TIER_LABEL_GRACE_MS = 3 * 60 * 1000;

/**
 * Pure: open, non-draft PRs carrying no `tier:*` label older than
 * {@link TIER_LABEL_GRACE_MS}.
 *
 * `tier-classifier.yml`'s only automatic producer is `pull_request_target`,
 * and that event has a 100% startup-failure rate since 2026-12-02 (#10950),
 * so no PR gets a tier label and `scripts/reviewed-merge.mjs`'s merge guard
 * fails closed on every one of them. `merge-queue.yml` and
 * the reviewed-merge job in `merge-queue.yml` both survive the same outage because each has a
 * schedule fallback; the tier label had none. This is that fallback.
 *
 * Drafts are skipped: a draft cannot merge, so it is picked up by the next
 * pass once it is marked ready.
 *
 * @param {Array<{number:number, isDraft?:boolean, labels?:Array<{name:string}>, createdAt?:string}>} prs
 * @param {number} [nowMs]
 * @returns {Array}
 */
export function selectPrsNeedingTierLabel(prs, nowMs = Date.now()) {
  return (prs ?? []).filter((pr) => {
    if (pr?.isDraft === true) return false;
    if (
      (pr?.labels ?? []).some((label) => String(label?.name ?? "").startsWith(TIER_LABEL_PREFIX))
    ) {
      return false;
    }
    if (hasInFlightTierClassifier(pr)) return false;
    const createdMs = Date.parse(pr?.createdAt ?? "");
    if (
      Number.isFinite(createdMs) &&
      nowMs - createdMs < TIER_LABEL_GRACE_MS &&
      !hasCompletedTierClassifier(pr)
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Dispatches `tier-classifier.yml` for each PR missing a tier label, capped at
 * {@link MAX_TIER_LABEL_DISPATCHES}. Each PR is isolated: one failed dispatch
 * never aborts the batch.
 *
 * This pass never applies a label itself. It only asks the classifier to run
 * through its documented `workflow_dispatch` path, so the classification
 * still happens inside that workflow's trust seam — base code only, PR head
 * read as data — and no protection is relaxed or bypassed.
 *
 * @param {{
 *   listPrs: () => Promise<Array>,
 *   dispatchTierClassifier: (number:number) => Promise<void>,
 *   nowMs?: number,
 *   dryRun?: boolean,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<{dispatched:number[]}>}
 */
export async function runTierLabelPass({
  listPrs,
  dispatchTierClassifier,
  nowMs = Date.now(),
  dryRun = false,
  log = () => {},
}) {
  const candidates = selectPrsNeedingTierLabel(await listPrs(), nowMs).slice(
    0,
    MAX_TIER_LABEL_DISPATCHES
  );

  const dispatched = [];
  for (const pr of candidates) {
    if (dryRun) {
      log(`[dry-run] would dispatch tier-classifier.yml for #${pr.number}`);
      dispatched.push(pr.number);
      continue;
    }
    try {
      await dispatchTierClassifier(pr.number);
      dispatched.push(pr.number);
      log(`dispatched tier-classifier.yml for #${pr.number}`);
    } catch (err) {
      log(`failed tier-label rescue of #${pr.number}: ${err.message}`);
    }
  }

  return { dispatched };
}

/**
 * Rescues the selected PRs: update-branch, approve any resulting
 * `action_required` runs (#3982 — the update-branch merge commit parks
 * exactly like the PR's original commit did), re-dispatch CI on the new
 * head SHA, then re-assert auto-merge (idempotent — belt-and-suspenders in
 * case the producing workflow's own enable failed transiently).
 *
 * @param {{
 *   listPrs: () => Promise<Array>,
 *   updateBranch: (number:number) => Promise<void>,
 *   approveRuns?: (number:number) => Promise<void>,
 *   dispatchCi: (headRefName:string) => Promise<void>,
 *   ensureAutoMerge: (number:number) => Promise<void>,
 *   dryRun?: boolean,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<number[]>} the PR numbers that were (or would be) rescued
 */
export async function runRescue({
  listPrs,
  updateBranch,
  approveRuns = async () => {},
  dispatchCi,
  ensureAutoMerge,
  dryRun = false,
  log = () => {},
}) {
  const prs = await listPrs();
  const selected = selectPrsToRescue(prs);
  const rescued = [];

  for (const pr of selected) {
    if (dryRun) {
      log(`[dry-run] would rescue #${pr.number} (${pr.headRefName})`);
      rescued.push(pr.number);
      continue;
    }
    // Each PR's rescue is isolated: a transient updateBranch/approveRuns/
    // dispatchCi/ensureAutoMerge failure on one PR must not abort the batch
    // — without this, one flaky call skipped every remaining PR in the
    // 30-minute pass.
    try {
      await updateBranch(pr.number);
      await approveRuns(pr.number);
      await dispatchCi(pr.headRefName);
      await ensureAutoMerge(pr.number);
      log(`rescued #${pr.number} (${pr.headRefName})`);
      rescued.push(pr.number);
    } catch (err) {
      log(`failed to rescue #${pr.number} (${pr.headRefName}): ${err.message}`);
    }
  }

  return rescued;
}

/** Every pass this script can run, in the order `run()` runs them. */
export const ALL_PASSES = Object.freeze(["rescue", "conductor", "gate-missing", "tier-labels"]);

/**
 * Which passes to run, from `--only=<name>[,<name>]`. Absent `--only` means all
 * of them, so the existing cron keeps its behaviour unchanged.
 *
 * The passes do not share a cadence. `runRescue` and `runGateMissingPass` each
 * spend a CI run per PR they touch, so they belong on the 30-minute cron and
 * nothing faster. `runTierLabelPass` only dispatches `tier-classifier.yml`,
 * which no PR's `CI Gate` waits on — and it is the one pass whose absence
 * blocks every merge (#10950), so it alone is worth a per-CI-run cadence.
 *
 * Throws on an unknown or empty name: a typo that silently ran no pass would
 * look exactly like a clean run with nothing to do.
 *
 * @param {readonly string[]} argv
 * @returns {Set<string>}
 */
export function selectedPasses(argv) {
  const flag = (argv ?? []).find((arg) => arg.startsWith("--only="));
  if (flag === undefined) return new Set(ALL_PASSES);

  const names = flag
    .slice("--only=".length)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) {
    throw new Error(`--only needs at least one pass (${ALL_PASSES.join(", ")})`);
  }
  for (const name of names) {
    if (!ALL_PASSES.includes(name)) {
      throw new Error(`--only: unknown pass "${name}" (${ALL_PASSES.join(", ")})`);
    }
  }
  return new Set(names);
}

/**
 * CLI entry: wires raw `gh` calls to {@link runRescue}, {@link runConductorPass},
 * {@link runGateMissingPass} and {@link runTierLabelPass}, each gated on
 * {@link selectedPasses}.
 */
async function run() {
  const dryRun = process.argv.includes("--dry-run");
  const passes = selectedPasses(process.argv);
  const log = (msg) => console.log(`[rescue-automation-prs] ${msg}`);

  const listPrs = async () =>
    JSON.parse(
      execFileSync(
        "gh",
        ["pr", "list", "--state", "open", "--json", PR_JSON_FIELDS, "--limit", "50"],
        { encoding: "utf-8" }
      )
    );

  const updateBranch = async (number) => {
    execFileSync("gh", ["pr", "update-branch", String(number)], { stdio: "inherit" });
  };

  const dispatchCi = async (headRefName) => {
    execFileSync("gh", ["workflow", "run", "ci.yml", "--ref", headRefName], { stdio: "inherit" });
  };

  const rescued = !passes.has("rescue")
    ? []
    : await runRescue({
        listPrs,
        updateBranch,
        approveRuns: async (number) => {
          // The update-branch merge commit above is itself GITHUB_TOKEN/
          // AUTOMATION_PAT-authored, so its own pull_request synchronize run
          // parks at action_required (#3684) exactly like the PR's original
          // commit did — see scripts/approve-automation-runs.mjs.
          await approvePendingRuns({
            getPr: async () =>
              JSON.parse(
                execFileSync(
                  "gh",
                  ["pr", "view", String(number), "--json", "headRefName,labels,author"],
                  {
                    encoding: "utf-8",
                  }
                )
              ),
            listRuns: async (headRefName) =>
              JSON.parse(
                execFileSync(
                  "gh",
                  [
                    "run",
                    "list",
                    "--branch",
                    headRefName,
                    "--status",
                    "action_required",
                    "--json",
                    "databaseId,status",
                    "--limit",
                    "50",
                  ],
                  { encoding: "utf-8" }
                )
              ),
            approveRun: async (runId) => {
              execFileSync(
                "gh",
                ["api", "-X", "POST", `repos/{owner}/{repo}/actions/runs/${runId}/approve`],
                { stdio: "inherit" }
              );
            },
            log,
          });
        },
        dispatchCi,
        ensureAutoMerge: async (number) => {
          // Routed through the same eligibility + trusted-author decision the
          // four producer workflows consult (#3982 AC4) — a direct, unconditional
          // `gh pr merge --auto` here would be a permanent bypass of the tier
          // gate hardened after #3787/#3871/#3972 for every PR this script's
          // BEHIND filter ever selects. Isolation from a failure here (or in
          // updateBranch/approveRuns/dispatchCi above) is handled once,
          // generically, by runRescue's per-PR try/catch.
          const labelsCsv = execFileSync(
            "gh",
            [
              "pr",
              "view",
              String(number),
              "--json",
              "labels",
              "-q",
              '[.labels[].name] | join(",")',
            ],
            { encoding: "utf-8" }
          ).trim();
          const authorLogin = execFileSync(
            "gh",
            ["pr", "view", String(number), "--json", "author", "-q", ".author.login"],
            { encoding: "utf-8" }
          ).trim();
          const decision = isAutomationMergeAllowed({
            labelNames: labelsCsv ? labelsCsv.split(",") : [],
            authorLogin,
          });
          if (!decision.eligible) {
            console.log(
              `[rescue-automation-prs] auto-merge not enabled for #${number}: ${decision.reason}`
            );
            return;
          }
          execFileSync(
            "gh",
            ["pr", "merge", String(number), "--auto", "--squash", "--delete-branch"],
            {
              stdio: "inherit",
            }
          );
        },
        dryRun,
        log,
      });

  const comment = async (number, body) => {
    execFileSync(
      "gh",
      [
        "api",
        "-X",
        "POST",
        `repos/{owner}/{repo}/issues/${number}/comments`,
        "--raw-field",
        `body=${AUTOMATION_MARKER}\n${body}`,
      ],
      { stdio: "inherit" }
    );
  };

  const commentsFor = async (number) =>
    JSON.parse(
      execFileSync(
        "gh",
        [
          "api",
          `repos/{owner}/{repo}/issues/${number}/comments?per_page=100`,
          "--jq",
          "[.[] | {body}]",
        ],
        { encoding: "utf-8" }
      )
    );

  const conductor = !passes.has("conductor")
    ? { commented: [], updated: [] }
    : await runConductorPass({
        listPrs,
        updateBranch,
        dispatchCi,
        comment,
        commentsFor,
        dryRun,
        log,
      });

  // A failed lookup returns null, which the selector treats as "skip": an
  // unreadable SHA is never dispatched, so it is never dispatched twice.
  const ghApiOrNull = (path, jq) => {
    try {
      return JSON.parse(execFileSync("gh", ["api", path, "--jq", jq], { encoding: "utf-8" }));
    } catch (err) {
      log(`gh api ${path} failed: ${err.message}`);
      return null;
    }
  };

  const gateMissing = !passes.has("gate-missing")
    ? { dispatched: [] }
    : await runGateMissingPass({
        listPrs: async () =>
          JSON.parse(
            execFileSync(
              "gh",
              ["pr", "list", "--state", "open", "--json", AGENT_PR_JSON_FIELDS, "--limit", "50"],
              { encoding: "utf-8" }
            )
          ),
        fetchCheckRuns: async (sha) =>
          ghApiOrNull(`repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100`, ".check_runs"),
        // Any dispatched ci.yml run on this SHA (queued, in progress or completed)
        // blocks a second dispatch. Filtered by the REST API, not `gh run list
        // --commit`, which is unreliable here.
        listCiDispatchRuns: async (sha) =>
          ghApiOrNull(
            `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?event=workflow_dispatch&head_sha=${sha}&per_page=10`,
            ".workflow_runs"
          ),
        dispatchCi,
        comment,
        commentsFor,
        dryRun,
        log,
      });

  // Fallback producer for the `tier:*` label while `pull_request_target` is
  // down (#10950). Dispatch only: the classifier itself does the labelling.
  const tierLabels = !passes.has("tier-labels")
    ? { dispatched: [] }
    : await runTierLabelPass({
        listPrs: async () =>
          JSON.parse(
            execFileSync(
              "gh",
              ["pr", "list", "--state", "open", "--json", TIER_PR_JSON_FIELDS, "--limit", "50"],
              { encoding: "utf-8" }
            )
          ),
        // No `--ref`: tier-classifier.yml's first step fails any dispatch that is
        // not from the default branch, which is what keeps the trust seam intact.
        dispatchTierClassifier: async (number) => {
          execFileSync("gh", ["workflow", "run", "tier-classifier.yml", "-f", `pr=${number}`], {
            stdio: "inherit",
          });
        },
        dryRun,
        log,
      });

  if (passes.has("rescue")) {
    console.log(
      `[rescue-automation-prs] ${dryRun ? "[dry-run] " : ""}rescued ${rescued.length} PR(s): ${
        rescued.map((n) => `#${n}`).join(", ") || "none"
      }`
    );
  }
  if (passes.has("conductor")) {
    console.log(
      `[rescue-automation-prs] ${dryRun ? "[dry-run] " : ""}conductor commented ${
        conductor.commented.length
      }, updated ${conductor.updated.length}`
    );
  }
  if (passes.has("gate-missing")) {
    log(
      `${dryRun ? "[dry-run] " : ""}gate-missing dispatched ${gateMissing.dispatched.length}: ${
        gateMissing.dispatched.map((n) => `#${n}`).join(", ") || "none"
      }`
    );
  }
  if (passes.has("tier-labels")) {
    log(
      `${dryRun ? "[dry-run] " : ""}tier-label dispatched ${tierLabels.dispatched.length}: ${
        tierLabels.dispatched.map((n) => `#${n}`).join(", ") || "none"
      }`
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().catch((err) => {
    process.stderr.write(`[rescue-automation-prs] Error: ${err.message}\n`);
    process.exit(1);
  });
}
