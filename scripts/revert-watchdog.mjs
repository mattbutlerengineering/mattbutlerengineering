#!/usr/bin/env node

/**
 * revert-watchdog.mjs — GitHub-issue side effects for the Revert Watchdog (#2958).
 *
 * The `.github/workflows/revert-watchdog.yml` "Revert Watchdog" job files a
 * 🚨 broken-main issue when main CI fails, then proposes a revert. Two gaps
 * (#2958, found via #2949):
 *
 *   1. The issue only carried `priority:critical` — invisible to the
 *      implement-queue, which claims exclusively from `--label "ready"` and
 *      prioritizes `ci-fix`. Fix: file with `ci-fix,ready,priority:critical`.
 *   2. Nothing ever closed the issue once main recovered. Fix: when a later
 *      main CI run is green, close any open watchdog issue whose culprit
 *      commit is an ancestor of the green run's SHA.
 *
 * Design: label/title/body construction and the close decision are pure
 * functions, unit-tested without the network. The GitHub + git mutations
 * live behind injected callbacks (`listOpenIssues` / `isAncestor` /
 * `closeIssue`); the CLI wires them to the real `@mbe/gh-client` and
 * `git merge-base --is-ancestor`.
 *
 * #3622 adds the baseline/blame decision that used to live as inline bash in
 * `revert-watchdog.yml` ("Check for baseline failure"), which only skipped
 * on an exact `parent_conclusion = "failure"` match — any other value
 * (`cancelled`, `null`, `unknown`, `skipped`, empty) fell through as an
 * innocent parent and blamed the child commit. The fix walks back past
 * inconclusive parents to the nearest conclusive ancestor (capped at
 * `BASELINE_WALK_CAP` commits), and — before proposing a destructive revert
 * on a genuine green-baseline break — checks whether the failing job's test
 * paths even overlap the culprit PR's changed files, downgrading to an
 * issue when they're disjoint. Same design: pure decision functions
 * (`classifyConclusion`, `extractFailingTestPaths`, `pathsAreDisjoint`,
 * `decideBaselineAction`) plus async orchestration with injected
 * collaborators (`walkToBaseline`, `resolveRevertAction`).
 *
 * #3743 closes a second conflation: the watchdog triggers on the whole "CI"
 * workflow run's rollup conclusion (`workflow_run.conclusion`), which spans
 * ~15+ jobs — most of them advisory (CodeQL, Container Security Scan,
 * Dockerfile Lint, Gitleaks). Any one of those failing flips the rollup to
 * "failure" and used to be treated as "main is broken," even when `CI Gate`
 * — the only required status check on `main` — actually passed.
 * `resolveRevertAction` now verifies `CI Gate` itself failed on the culprit
 * commit (via `getConclusionForSha`, now backed by `gh api
 * .../check-runs` scoped to `REQUIRED_CHECK_NAME`, not a workflow-run
 * rollup) before doing anything else; a confirmed-passing `CI Gate` skips
 * immediately, without filing an issue or proposing a revert.
 *
 * Usage:
 *   node scripts/revert-watchdog.mjs create-issue --sha <sha> --pr <number>
 *   node scripts/revert-watchdog.mjs close-recovered --sha <green-sha>
 *   node scripts/revert-watchdog.mjs check-baseline --sha <sha> --pr <number> --run-id <id>
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createGhClient, COORDINATION_LABELS } from "@mbe/gh-client";
import { fileIssueViaGhClient } from "./lib/issue-filing.mjs";
import { AUTOMATION_MARKER } from "./lib/automation-marker.mjs";
import { HUMAN_BLOCKING_LABELS } from "./check-ready-label-exclusive.mjs";

/** Pure: builds the original watchdog issue title (format unchanged, #2958). */
export function buildBrokenMainTitle(sha) {
  return `🚨 CRITICAL: Broken Main at commit ${sha}`;
}

/** Pure: builds the original watchdog issue body (culprit/PR detection unchanged). */
export function buildBrokenMainBody(sha, prNumber) {
  return `The main branch CI is currently FAILING.

**Culprit:** commit ${sha}
**PR:** #${prNumber}
**Action Required:** Investigating or revert immediately.`;
}

/**
 * Labels on a broken-main issue: `ci-fix` + `ready` (#2958) alongside the
 * pre-existing `priority:critical`, so the implement-queue's Phase 1
 * (`--label ready`, prioritized by `ci-fix`) actually sees it. `ready` is
 * sourced from `@mbe/gh-client`'s coordination-label machine rather than a
 * re-typed string literal.
 */
export const BROKEN_MAIN_LABELS = ["ci-fix", COORDINATION_LABELS.READY, "priority:critical"];

const CULPRIT_SHA_PATTERN = /Broken Main at commit ([0-9a-f]{7,40})/;

/** Pure: extracts the culprit commit SHA from a watchdog issue's title, or null. */
export function extractCulpritSha(issue) {
  const match = CULPRIT_SHA_PATTERN.exec(issue?.title ?? "");
  return match ? match[1] : null;
}

/** Pure: comment posted when auto-closing a recovered watchdog issue. */
export function buildRecoveryComment(greenSha) {
  return `Main has recovered — commit ${greenSha} passed CI and is a descendant of the culprit commit. Auto-closing.`;
}

/**
 * Pure: given open watchdog issues and a precomputed ancestry lookup
 * (culprit SHA -> "is this SHA an ancestor of the green run" boolean),
 * return the issues that should be auto-closed.
 *
 * @param {Array<{number:number, title:string}>} openIssues
 * @param {Record<string, boolean>} ancestryBySha
 * @returns {Array} subset of openIssues (new array; input is not mutated)
 */
export function selectIssuesToClose(openIssues, ancestryBySha) {
  return (openIssues ?? []).filter((issue) => {
    const sha = extractCulpritSha(issue);
    return sha != null && ancestryBySha[sha] === true;
  });
}

/**
 * Auto-close watchdog issues whose culprit commit is now an ancestor of a
 * green main CI run.
 *
 * @param {{
 *   listOpenIssues: () => Promise<Array>,
 *   isAncestor: (culpritSha:string, greenSha:string) => Promise<boolean>,
 *   closeIssue: (number:number, comment:string) => Promise<void>,
 *   greenSha: string,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<number[]>} the issue numbers that were closed
 */
export async function runAutoCloseWatchdog({
  listOpenIssues,
  isAncestor,
  closeIssue,
  greenSha,
  log = () => {},
}) {
  const issues = await listOpenIssues();
  const culpritShas = [...new Set(issues.map(extractCulpritSha).filter((sha) => sha != null))];

  const ancestryBySha = {};
  for (const sha of culpritShas) {
    ancestryBySha[sha] = await isAncestor(sha, greenSha);
  }

  const toClose = selectIssuesToClose(issues, ancestryBySha);
  const comment = buildRecoveryComment(greenSha);

  for (const issue of toClose) {
    await closeIssue(issue.number, comment);
    log(`closed #${issue.number} (recovered at ${greenSha})`);
  }

  return toClose.map((issue) => issue.number);
}

// ---------------------------------------------------------------------------
// Baseline / blame decision (#3622)
// ---------------------------------------------------------------------------

/** Max ancestors to walk back past inconclusive CI runs before giving up. */
export const BASELINE_WALK_CAP = 10;

/**
 * The only required status check on `main` per branch protection (see
 * gotchas.md's CI section). The "CI" workflow run that triggers this
 * watchdog is a rollup of ~15+ jobs (CodeQL, Container Security Scan,
 * Dockerfile Lint, Gitleaks, etc.) — most of them advisory. Attributing
 * "main is broken" to whichever commit was HEAD when *any* of those jobs
 * failed, rather than specifically `CI Gate`, is the conflation behind
 * #3743.
 */
export const REQUIRED_CHECK_NAME = "CI Gate";

const CONCLUSIVE_CONCLUSIONS = new Set(["success", "failure"]);

/**
 * Pure: classifies a `gh run list` conclusion into the three states that
 * matter for blame — a real pass, a real fail, or "we don't actually know"
 * (`cancelled`, `skipped`, `null`, `undefined`, `""`, anything else).
 */
export function classifyConclusion(conclusion) {
  return CONCLUSIVE_CONCLUSIONS.has(conclusion) ? conclusion : "inconclusive";
}

const FAIL_LINE_PATTERN = /FAIL\s+(\S+\.\w+)/g;

/**
 * Pure: extracts the unique file paths named on vitest `FAIL <path> > ...`
 * lines out of `gh run view --log-failed` output. Best-effort — a log
 * format vitest doesn't use yields `[]`, which callers treat as "no
 * evidence either way" rather than an error.
 */
export function extractFailingTestPaths(logText) {
  if (!logText) return [];
  const paths = new Set();
  for (const match of logText.matchAll(FAIL_LINE_PATTERN)) {
    paths.add(match[1]);
  }
  return [...paths];
}

/**
 * Pure: extracts a named check run's conclusion from a commit's check-runs
 * list (as returned by `gh api .../commits/<sha>/check-runs`, `.check_runs`
 * field). Returns `null` when that check hasn't reported for this commit —
 * treated as inconclusive by callers, never as "passed" (#3743).
 */
export function extractCheckRunConclusion(checkRuns, name) {
  const match = (checkRuns ?? []).find((run) => run?.name === name);
  return match?.conclusion ?? null;
}

/**
 * Pure: the conclusion of the latest completed run of check `name` that
 * passed or failed, ordered by `completed_at`, from a `check-runs?filter=all`
 * list (every attempt, not just the latest). Returns `null` when no run of
 * the check was conclusive — inconclusive to callers, never "passed".
 *
 * Why `filter=all` (PR #8795): revert-watchdog reruns a red main run once,
 * and that rerun can be cancelled before it finishes. The commit's latest
 * check runs then hold no `CI Gate` (measured on f29ad0d49), so a latest-only
 * read made the baseline walk step past the broken commit and blame the next,
 * innocent one. A cancelled rerun is ignored here, so the earlier attempt's
 * `failure` still counts; a rerun that passed is later and wins. A rerun
 * still running that started after the newest verdict makes the read `null`
 * (#8826): the earlier attempt's `failure` is stale, not the commit's result.
 *
 * @param {Array<{name?:string, status?:string, conclusion?:string|null, completed_at?:string|null}>|null|undefined} checkRuns
 * @param {string} name
 * @returns {"success"|"failure"|null}
 */
export function selectLatestConclusiveCheckRun(checkRuns, name) {
  let latest = null;
  let newestStart = Number.NEGATIVE_INFINITY;
  for (const run of checkRuns ?? []) {
    if (run?.name !== name) continue;
    if (run.status !== "completed") {
      // A rerun still running has no verdict yet (#8826). Only a row with a
      // usable started_at can be placed in time; an unplaceable one is ignored.
      const startedAt = Date.parse(run.started_at ?? "");
      if (!Number.isNaN(startedAt)) newestStart = Math.max(newestStart, startedAt);
      continue;
    }
    if (!CONCLUSIVE_CONCLUSIONS.has(run.conclusion)) continue;
    const completedAt = Date.parse(run.completed_at ?? "");
    if (Number.isNaN(completedAt)) continue;
    if (!latest || completedAt > latest.completedAt) {
      latest = { completedAt, conclusion: run.conclusion };
    }
  }
  // An in-progress attempt that started after the newest verdict supersedes
  // it: inconclusive, so the baseline walk does not read the stale failure.
  if (latest && newestStart > latest.completedAt) return null;
  return latest?.conclusion ?? null;
}

/**
 * Pure: the `gh` arguments that list every run of the required check on
 * `sha`, across attempts (`filter=all`) and pages (`--paginate` follows the
 * Link header; `per_page=100` is the endpoint's maximum).
 */
export function requiredCheckRunsGhArgs(sha) {
  const checkName = encodeURIComponent(REQUIRED_CHECK_NAME);
  return [
    "api",
    `repos/{owner}/{repo}/commits/${sha}/check-runs?check_name=${checkName}&filter=all&per_page=100`,
    "--paginate",
    "--jq",
    ".check_runs[]",
  ];
}

/**
 * Pure: parses the newline-delimited check-run objects emitted by
 * `gh api --paginate --jq '.check_runs[]'` into a single array.
 *
 * `--paginate` is load-bearing, not defensive. GitHub's default page size for
 * the check-runs endpoint is 30, and this repo's HEAD commits already carry
 * 31+ check runs (several are other automation's own `workflow_run` checks,
 * so the count only grows). An unpaginated read can therefore drop
 * `REQUIRED_CHECK_NAME` off page 1 entirely, which `extractCheckRunConclusion`
 * reports as `null` — inconclusive — silently degrading this module back
 * toward the rollup-conflation behaviour #3743 exists to fix.
 *
 * A malformed line is skipped rather than discarding the whole response: a
 * partial read still beats treating a real `CI Gate` result as inconclusive.
 */
export function parseCheckRunsJsonl(raw) {
  const runs = [];
  for (const line of String(raw ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      runs.push(JSON.parse(trimmed));
    } catch {
      // Skip unparseable line; a partial list is more useful than none.
    }
  }
  return runs;
}

/** The first two path segments — this monorepo's `<category>/<package>` boundary. */
function pathArea(filePath) {
  return filePath.split("/").slice(0, 2).join("/");
}

/**
 * Pure: true when none of `changedFiles` share a package area with any of
 * `failingTestPaths`. Empty input on either side is "not disjoint" — with no
 * evidence of a mismatch, don't downgrade the revert.
 */
export function pathsAreDisjoint(failingTestPaths, changedFiles) {
  if (!failingTestPaths?.length || !changedFiles?.length) return false;
  const failingAreas = new Set(failingTestPaths.map(pathArea));
  return !changedFiles.some((f) => failingAreas.has(pathArea(f)));
}

/**
 * Pure: combines a resolved baseline with the failing-test/changed-file
 * overlap check into the action the workflow should take.
 *
 * @param {{baseline: {sha:string, conclusion:"success"|"failure"}|null, failingTestPaths?:string[], changedFiles?:string[]}} args
 * @returns {{action:"skip"|"issue-only"|"issue-and-revert", reason:string}}
 */
export function decideBaselineAction({ baseline, failingTestPaths = [], changedFiles = [] }) {
  if (baseline?.conclusion === "failure") {
    return {
      action: "skip",
      reason: `parent CI baseline was a pre-existing failure at ${baseline.sha}`,
    };
  }

  if (baseline?.conclusion !== "success") {
    return {
      action: "issue-only",
      reason: `no conclusive CI baseline found within ${BASELINE_WALK_CAP} commits`,
    };
  }

  if (pathsAreDisjoint(failingTestPaths, changedFiles)) {
    return {
      action: "issue-only",
      reason: "failing test paths are disjoint from the culprit PR's changed files",
    };
  }

  return {
    action: "issue-and-revert",
    reason: `genuine break on green baseline ${baseline.sha}`,
  };
}

/**
 * Walks back from `parentSha` through ancestor commits (via injected
 * `getParentSha`), classifying each one's CI conclusion (via injected
 * `getConclusionForSha`) until it finds a conclusive one or hits `cap`.
 *
 * @param {{
 *   parentSha: string,
 *   getConclusionForSha: (sha:string) => Promise<string|null|undefined>,
 *   getParentSha: (sha:string) => Promise<string|null>,
 *   cap?: number,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<{sha:string, conclusion:"success"|"failure"}|null>}
 */
export async function walkToBaseline({
  parentSha,
  getConclusionForSha,
  getParentSha,
  cap = BASELINE_WALK_CAP,
  log = () => {},
}) {
  let sha = parentSha;
  for (let i = 0; i < cap && sha; i++) {
    const conclusion = await getConclusionForSha(sha);
    const classified = classifyConclusion(conclusion);
    if (classified !== "inconclusive") {
      return { sha, conclusion: classified };
    }
    log(`baseline walk: ${sha} was ${conclusion ?? "no CI run found"} — checking its parent`);
    sha = await getParentSha(sha);
  }
  return null;
}

const GHSA_ID_PATTERN = /GHSA-[a-zA-Z0-9]{4}-[a-zA-Z0-9]{4}-[a-zA-Z0-9]{4}/g;

/**
 * Pure: extracts the unique GHSA advisory IDs referenced in a `pnpm audit` /
 * `pnpm repo-audit` failure log (the "More info" line's advisories URL).
 * Best-effort, same shape as `extractFailingTestPaths` — a log with no
 * advisory findings yields `[]`.
 */
export function extractAuditGhsaIds(logText) {
  if (!logText) return [];
  return [...new Set(String(logText).match(GHSA_ID_PATTERN) ?? [])];
}

/**
 * Pure: classifies the culprit's required-check (`CI Gate`) failure as
 * attributable to its diff, diff-independent, or inconclusive (#3855) — a
 * `pnpm audit` advisory can red `CI Gate` from a freshly-published,
 * zero-code-change CVE (see gotchas.md § Dependencies), and the pre-existing
 * baseline/overlap pipeline has no way to catch that: audit output carries
 * no `FAIL <path>` lines, so `pathsAreDisjoint` always no-ops on it.
 *
 *   - `"attributable"`: real vitest FAIL evidence exists (`failingTestPaths`
 *     is non-empty) — a genuine code-caused signal exists regardless of what
 *     else is in the log; proceed to the baseline pipeline unchanged.
 *   - `"diff-independent"`: no test-failure evidence, and the log itself
 *     carries `pnpm audit` GHSA findings — abstain from revert/broken-main.
 *   - `"inconclusive"`: no log text to classify with (expired run, fetch
 *     failure, or simply not wired by the caller) — falls through to the
 *     pre-#3855 pipeline exactly as before. Never conflated with a positive
 *     `"diff-independent"` finding.
 */
export function classifyCulpritFailure({ logText, failingTestPaths = [] }) {
  if (failingTestPaths.length > 0) return "attributable";
  if (!logText) return "inconclusive";
  return extractAuditGhsaIds(logText).length > 0 ? "diff-independent" : "attributable";
}

/**
 * Top-level orchestrator: first verifies the required status check
 * (`CI Gate`) actually failed on the culprit commit itself (#3743) — a
 * `workflow_run.conclusion === "failure"` trigger is a rollup of the whole
 * "CI" workflow and can fire from a non-required job (CodeQL, Container
 * Security Scan, etc.) failing while `CI Gate` passed. Next, it classifies
 * the culprit's own failure log (#3855) — a real `pnpm audit` advisory
 * finding with no test-failure evidence is diff-independent (the CVE
 * database updated, not the diff) and abstains immediately, before ever
 * walking the baseline, since the baseline/overlap pipeline has no way to
 * catch this case (audit output carries no `FAIL <path>` lines). Only past
 * both of those gates does it resolve the baseline, then — only for a green
 * baseline, where the overlap check is actually relevant — fetch the
 * failing test paths and the culprit PR's changed files to decide the final
 * action.
 *
 * `getConclusionForSha` is deliberately reused for both the culprit check
 * and the ancestor walk — both ask the same question ("did the required
 * check fail for this sha"), just for different commits.
 *
 * @param {{
 *   culpritSha: string,
 *   parentSha: string,
 *   prNumber: number|string,
 *   getConclusionForSha: (sha:string) => Promise<string|null|undefined>,
 *   getParentSha: (sha:string) => Promise<string|null>,
 *   getFailingTestPaths: () => Promise<string[]>,
 *   getChangedFiles: (prNumber:number|string) => Promise<string[]>,
 *   getCulpritLogText?: () => Promise<string|null>,
 *   cap?: number,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<{action:"skip"|"issue-only"|"issue-and-revert", reason:string, ghsaIds?:string[]}>}
 */
export async function resolveRevertAction({
  culpritSha,
  parentSha,
  prNumber,
  getConclusionForSha,
  getParentSha,
  getFailingTestPaths,
  getChangedFiles,
  getCulpritLogText = async () => null,
  cap = BASELINE_WALK_CAP,
  log = () => {},
}) {
  const culpritConclusion = classifyConclusion(await getConclusionForSha(culpritSha));
  if (culpritConclusion === "success") {
    return {
      action: "skip",
      reason: `required check '${REQUIRED_CHECK_NAME}' passed on the culprit commit — the workflow-run failure was in a non-required job, not attributing`,
    };
  }

  const culpritLogText = await getCulpritLogText();
  const attribution = classifyCulpritFailure({
    logText: culpritLogText,
    failingTestPaths: extractFailingTestPaths(culpritLogText),
  });

  if (attribution === "diff-independent") {
    const ghsaIds = extractAuditGhsaIds(culpritLogText);
    return {
      action: "skip",
      reason: `required check '${REQUIRED_CHECK_NAME}' failure is diff-independent — pnpm audit surfaced ${ghsaIds.join(", ")}, not caused by this commit's diff; file a ci-fix issue instead of attributing`,
      ghsaIds,
    };
  }

  const baseline = await walkToBaseline({ parentSha, getConclusionForSha, getParentSha, cap, log });

  if (baseline?.conclusion !== "success") {
    return decideBaselineAction({ baseline });
  }

  const [failingTestPaths, changedFiles] = await Promise.all([
    getFailingTestPaths(),
    getChangedFiles(prNumber).catch(() => []), // gh transient failure — [] is fail-safe: pathsAreDisjoint never downgrades a revert on missing evidence
  ]);

  return decideBaselineAction({ baseline, failingTestPaths, changedFiles });
}

// ---------------------------------------------------------------------------
// ci-fix issue builders (#3855)
//
// resolveRevertAction()'s "diff-independent" outcome still returns
// action:"skip" — the pre-existing three-state action contract, and the
// value the untouched revert-watchdog.yml already reads to suppress both
// the broken-main issue and the revert PR (#3743's `skip` branch). The
// `ghsaIds` field is what distinguishes this "skip, but go file a narrower
// issue instead" case from an ordinary "nothing to do" skip; checkBaseline()
// below is the only reader of that field. Titles/bodies are pure and
// unit-tested the same way buildBrokenMainTitle/Body are; the GitHub
// mutation lives in fileAuditCiFixIssue(), which shares createIssue()'s
// search -> state -> create/reopen path (fileIssueViaGhClient).
// ---------------------------------------------------------------------------

/** Pure: builds the ci-fix issue title naming the GHSA id(s) an audit-only `CI Gate` failure surfaced (#3855). */
export function buildAuditCiFixTitle(ghsaIds) {
  return `ci-fix: pnpm audit flagged ${ghsaIds.join(", ")} (diff-independent CI Gate failure)`;
}

/** Pure: builds the ci-fix issue body naming the culprit commit and GHSA id(s), and the reason no revert was proposed. */
export function buildAuditCiFixBody(sha, ghsaIds) {
  return `\`CI Gate\` failed at commit ${sha} solely because \`pnpm audit\` (run via \`pnpm repo-audit\`) reported ${ghsaIds.join(", ")} — a freshly-published transitive CVE, not this commit's diff.

Per .claude/rules/gotchas.md § Dependencies, this is expected: the advisory database updates live and can red \`main\` with zero code change. No revert was proposed and no broken-main issue was filed for this commit.

**Fix:** add a scoped \`overrides\` entry in \`pnpm-workspace.yaml\` for the patched version, or — if no override is possible — \`audit.ignore\` there alongside this tracking issue.`;
}

const AUDIT_CI_FIX_TITLE_PATTERN =
  /^ci-fix: pnpm audit flagged (.+) \(diff-independent CI Gate failure\)$/;

/** Pure: extracts the GHSA id(s) out of a ci-fix issue's title, or `[]` if it doesn't match. */
export function extractAuditCiFixGhsaIds(issue) {
  const match = AUDIT_CI_FIX_TITLE_PATTERN.exec(issue?.title ?? "");
  return match ? match[1].split(", ") : [];
}

/**
 * Pure: true when `issue` is an audit ci-fix issue whose GHSA set matches
 * `ghsaIds` exactly (order-independent) — the dedupe match for
 * `fileAuditCiFixIssue`, the role `extractCulpritSha` plays for broken-main.
 *
 * @param {{title?: string}} issue
 * @param {string[]} ghsaIds
 * @returns {boolean}
 */
export function matchesAuditCiFixGhsaSet(issue, ghsaIds) {
  const key = [...ghsaIds].sort().join(",");
  return extractAuditCiFixGhsaIds(issue).slice().sort().join(",") === key;
}

// ---------------------------------------------------------------------------
// Revert PR lifecycle (#3691)
//
// A revert PR proposed by "Propose Revert PR" (above) asserts the repo is
// broken. When main is fixed forward instead — the common case, per the
// 2026-08-02 process retro (4 revert PRs opened, 0 merged) — nothing ever
// told the revert PR that. It's left open, a stale false signal.
//
// Design mirrors runAutoCloseWatchdog: pure title/body/decision functions,
// unit-tested without the network; the GitHub mutations live behind injected
// callbacks in runCloseStaleRevertPrs.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Revert target + outcome (#6040). The "Propose Revert PR" step used to revert
// HEAD; the job checks out main's tip at workflow-run time, so any commit
// landing during CI (~15+ min) became the target instead of the culprit
// (PR #6012 reverted a heartbeat row, not #6009). The target is the culprit
// sha the workflow already carries; these pure functions pin that and decide
// whether the result is safe to present as a revert PR.
// ---------------------------------------------------------------------------

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/;

/**
 * Pure: the commit to revert. Always the culprit — never HEAD. Throws on
 * anything that is not a full 40-hex sha so a blank/garbled value can never
 * fall through to reverting something else.
 */
export function resolveRevertTarget({ culpritSha }) {
  const sha = typeof culpritSha === "string" ? culpritSha.trim().toLowerCase() : "";
  if (!FULL_SHA_PATTERN.test(sha)) {
    throw new Error(`culprit sha is not a full 40-hex commit sha: "${culpritSha}"`);
  }
  return sha;
}

/**
 * Pure: whether a finished revert attempt may become a revert PR. A non-zero
 * exit (conflict, or culprit already reverted) or an empty diff must not be
 * presented as a revert; the caller opens no PR and says why on the issue.
 */
export function classifyRevertAttempt({ exitCode, changedFileCount }) {
  if (exitCode !== 0) {
    return {
      action: "skip",
      reason: "revert of the culprit did not apply cleanly (conflict or already reverted)",
    };
  }
  if (!Number.isInteger(changedFileCount) || changedFileCount <= 0) {
    return { action: "skip", reason: "revert of the culprit produced an empty diff" };
  }
  return { action: "open-pr", reason: "culprit reverted cleanly with a non-empty diff" };
}

/** Pure: builds a revert PR body carrying a machine-readable link to the
 * breakage issue it was opened for, alongside the pre-existing culprit-PR
 * reference. `extractBreakageIssueNumber` parses the link back out — do not
 * change the "Opened for #<n>" phrasing without updating both. */
export function buildRevertPrBody(culpritPrNumber, issueNumber) {
  return `Automatically proposed revert of #${culpritPrNumber} due to CI failure on main.

Opened for #${issueNumber}.`;
}

const BREAKAGE_ISSUE_PATTERN = /Opened for #(\d+)/;

/** Pure: extracts the breakage-issue number from a revert PR body, or null. */
export function extractBreakageIssueNumber(body) {
  const match = BREAKAGE_ISSUE_PATTERN.exec(body ?? "");
  return match ? Number(match[1]) : null;
}

const CLOSING_KEYWORD_PATTERN = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;

/** Pure: issue numbers a PR body closes via GitHub closing keywords
 * (`Closes #N`, `fixes #N`, ...), deduped and ascending. References inside
 * fenced code blocks do not close anything on GitHub, so they are ignored. */
export function extractClosedIssueNumbers(body) {
  const prose = (body ?? "").replace(/```[\s\S]*?```/g, "");
  const numbers = new Set();
  for (const match of prose.matchAll(CLOSING_KEYWORD_PATTERN)) numbers.add(Number(match[1]));
  return [...numbers].sort((a, b) => a - b);
}

/** Pure: the issues a merged revert should put back in the queue — still
 * closed as `completed`, and closed by the culprit PR's own merge commit
 * (not by an unrelated later change). */
export function planIssueReopens({ issues, culpritMergeSha }) {
  if (!culpritMergeSha) return [];
  return (issues ?? [])
    .filter(
      (issue) =>
        issue.state === "closed" &&
        issue.state_reason === "completed" &&
        issue.closedByCommit === culpritMergeSha
    )
    .map((issue) => issue.number);
}

/** Pure: comment posted on an issue reopened because its fix was reverted. */
export function buildReopenComment(revertPrNumber, culpritPrNumber) {
  return `Reopened: the change that closed this issue (#${culpritPrNumber}) was reverted by #${revertPrNumber}. The work is no longer on main, so this is back in the queue.`;
}

const REVERT_TITLE_CULPRIT_PATTERN = /^revert: #(\d+) /;

/**
 * Reopens the issues a reverted culprit PR had closed, once the revert PR
 * has actually merged (a proposed revert closed unmerged reopens nothing).
 *
 * @param {{
 *   revertPr: {number:number, merged:boolean, title:string},
 *   getCulpritPr: (n:number) => Promise<{number:number, body:string, merge_commit_sha:string|null}>,
 *   getIssue: (n:number) => Promise<{number:number, state:string, state_reason:string|null, closedByCommit:string|null}|null>,
 *   reopenIssue: (n:number, comment:string, opts:{markReady:boolean}) => Promise<void>,
 * }} deps
 * @returns {Promise<number[]>} the issue numbers reopened
 */
export async function runReopenOnRevertMerge({ revertPr, getCulpritPr, getIssue, reopenIssue }) {
  if (!revertPr?.merged || !isRevertWatchdogPr(revertPr)) return [];
  const culpritNumber = Number(REVERT_TITLE_CULPRIT_PATTERN.exec(revertPr.title)?.[1]);
  const culprit = await getCulpritPr(culpritNumber);
  const candidates = extractClosedIssueNumbers(culprit?.body);
  const issues = [];
  for (const n of candidates) {
    const issue = await getIssue(n);
    if (issue) issues.push(issue);
  }
  const toReopen = planIssueReopens({ issues, culpritMergeSha: culprit?.merge_commit_sha });
  const comment = buildReopenComment(revertPr.number, culpritNumber);
  for (const n of toReopen) {
    // An Owner-only issue is reopened but never re-queued for the drain (#9885).
    const labels = issues.find((i) => i.number === n)?.labels ?? [];
    const humanBlocked = HUMAN_BLOCKING_LABELS.some((l) => labels.includes(l));
    await reopenIssue(n, comment, { markReady: !humanBlocked });
  }
  return toReopen;
}

const REVERT_WATCHDOG_TITLE_PATTERN = /^revert: #\d+ \(fixes broken main\)$/;

/** Pure: true for a PR opened by this script's "Propose Revert PR" step.
 * Deliberately narrower than "any PR titled revert: ..." — the unrelated
 * auto-rollback workflow also opens PRs titled "revert: auto-rollback ..."
 * with no breakage-issue link, and must not be auto-closed by this logic. */
export function isRevertWatchdogPr(pr) {
  return REVERT_WATCHDOG_TITLE_PATTERN.test(pr?.title ?? "");
}

/** Pure: true when a PR carries the `needs-review` label — the escape hatch
 * for a revert that's a human product call (as #3559 was, per #3584), never
 * auto-closed by this logic. */
export function hasNeedsReviewLabel(pr) {
  return (pr?.labels ?? []).some((label) => label?.name === "needs-review");
}

/**
 * Pure: whether a green main CI run stranded a deploy that must be re-asked
 * for.
 *
 * `deploy-services.yml`'s `Wait for CI` job exits as soon as the `Build` check
 * run concludes outside `success,skipped`. When `confirm-red` above then
 * re-runs the failed jobs and attempt 2 is green, that deploy is already
 * failed and nothing re-triggers it, so the commit sits on `main` undeployed
 * (2 of 167 deploy runs in the 7 days to 2026-12-13, both at `Wait for CI`,
 * both on commits whose CI went green on attempt 2).
 *
 * Narrow on purpose. `runAttempt > 1` is what distinguishes a stranded deploy
 * from a first-attempt green, and the `mainHeadSha` equality keeps a newer
 * head's own push-triggered deploy from being pre-empted by an older ref.
 * Asking for the run is additive: the dispatched run re-reads the circuit
 * breaker and waits on `Build` itself, so a commit whose CI is really red
 * still deploys nothing.
 */
export function decideStrandedDeployRedispatch({
  ciConclusion,
  ciRunAttempt,
  headSha,
  mainHeadSha,
  deployRuns = [],
}) {
  if (ciConclusion !== "success") {
    return { dispatch: false, reason: `CI concluded ${ciConclusion ?? "nothing"}, not success` };
  }
  if (!(Number(ciRunAttempt) > 1)) {
    return { dispatch: false, reason: "CI went green on attempt 1, so no deploy read a failure" };
  }
  if (!headSha || !mainHeadSha) {
    return { dispatch: false, reason: "a sha was unreadable" };
  }
  if (headSha !== mainHeadSha) {
    return {
      dispatch: false,
      reason: `main has moved past ${headSha}; its new head owns its own deploy`,
    };
  }
  const runs = deployRuns ?? [];
  if (runs.some((run) => run?.status !== "completed")) {
    return { dispatch: false, reason: `a deploy for ${headSha} is still running` };
  }
  if (runs.some((run) => run?.conclusion === "success")) {
    return { dispatch: false, reason: `${headSha} already deployed` };
  }
  if (!runs.some((run) => run?.conclusion === "failure")) {
    return { dispatch: false, reason: `no deploy for ${headSha} failed` };
  }
  return {
    dispatch: true,
    reason: `the deploy for ${headSha} failed before CI's re-run went green`,
  };
}

/** Pure: comment posted when auto-closing a revert PR main fixed forward. */
export function buildRevertClosedComment(greenSha) {
  return `Main was fixed forward — commit ${greenSha} passed CI, and the breakage issue this revert was opened for is now closed. Auto-closing; no revert needed.`;
}

/**
 * Pure: the three-input close decision. All three must line up — the
 * breakage issue closed, main green, and no human review flag — before a
 * revert PR is ever auto-closed.
 */
export function shouldCloseRevertPr({ issueState, mainConclusion, hasNeedsReview }) {
  if (hasNeedsReview) return false;
  if (issueState !== "closed") return false;
  if (mainConclusion !== "success") return false;
  return true;
}

/**
 * Pure: given already-filtered revert-watchdog PRs, a lookup of breakage
 * issue state by number, and main's CI conclusion, returns the subset that
 * should be auto-closed (new array; input is not mutated).
 *
 * @param {Array<{number:number, body:string, labels?:Array<{name:string}>}>} prs
 * @param {{issueStateByNumber: Record<number, string>, mainConclusion: string|null}} args
 */
export function selectRevertPrsToClose(prs, { issueStateByNumber, mainConclusion }) {
  return (prs ?? []).filter((pr) => {
    if (hasNeedsReviewLabel(pr)) return false;
    const issueNumber = extractBreakageIssueNumber(pr.body);
    if (issueNumber == null) return false;
    return shouldCloseRevertPr({
      issueState: issueStateByNumber[issueNumber],
      mainConclusion,
      hasNeedsReview: false,
    });
  });
}

/**
 * Auto-close revert PRs whose breakage issue has closed and whose base
 * branch (main) is green. Fetches each unique breakage issue's state once,
 * even when multiple revert PRs reference the same issue.
 *
 * @param {{
 *   listOpenRevertPrs: () => Promise<Array>,
 *   getIssueState: (issueNumber:number) => Promise<string|null>,
 *   getMainConclusion: (mainSha:string) => Promise<string|null>,
 *   closePr: (number:number, comment:string) => Promise<void>,
 *   mainSha: string,
 *   log?: (msg:string) => void,
 * }} deps
 * @returns {Promise<number[]>} the PR numbers that were closed
 */
export async function runCloseStaleRevertPrs({
  listOpenRevertPrs,
  getIssueState,
  getMainConclusion,
  closePr,
  mainSha,
  log = () => {},
}) {
  const revertPrs = (await listOpenRevertPrs()).filter(isRevertWatchdogPr);
  if (revertPrs.length === 0) return [];

  const mainConclusion = await getMainConclusion(mainSha);

  const issueNumbers = [
    ...new Set(revertPrs.map((pr) => extractBreakageIssueNumber(pr.body)).filter((n) => n != null)),
  ];
  const issueStateByNumber = {};
  for (const issueNumber of issueNumbers) {
    issueStateByNumber[issueNumber] = await getIssueState(issueNumber);
  }

  const toClose = selectRevertPrsToClose(revertPrs, { issueStateByNumber, mainConclusion });
  const comment = buildRevertClosedComment(mainSha);

  for (const pr of toClose) {
    await closePr(pr.number, comment);
    log(`closed #${pr.number} (breakage issue closed, main green at ${mainSha})`);
  }

  return toClose.map((pr) => pr.number);
}

/** True if `culpritSha` is an ancestor of `greenSha` in local git history. */
function isAncestorViaGit(culpritSha, greenSha) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", culpritSha, greenSha], {
      stdio: "ignore",
    });
    return true;
  } catch {
    // Non-zero exit: not an ancestor (or SHA unknown locally) — treat as "not yet recovered".
    return false;
  }
}

/** The parent SHA of `sha` in local git history, or null at the root commit. */
function getParentShaViaGit(sha) {
  try {
    return execFileSync("git", ["rev-parse", `${sha}^`], { encoding: "utf-8" }).trim();
  } catch {
    return null;
  }
}

/**
 * Raw `gh run view --log-failed` text for a CI run. Best-effort: any failure
 * to fetch (run too old, log expired, network hiccup) yields `null`. Shared
 * by `checkBaseline`'s failing-test-paths overlap check and the culprit-log
 * fetch that feeds `classifyCulpritFailure` (#3855) — both ask about the
 * same failing run, so `checkBaseline` fetches it once and passes the text
 * to `extractFailingTestPaths` directly rather than going through a second
 * wrapper.
 */
function fetchRunLogViaGh(runId) {
  if (!runId) return null;
  try {
    return execFileSync("gh", ["run", "view", runId, "--log-failed"], {
      encoding: "utf-8",
      timeout: 30_000,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

/**
 * The `CI Gate` required check's conclusion for `sha`, via `gh api
 * .../commits/<sha>/check-runs` (#3743), reading every attempt and taking the
 * latest conclusive one (`selectLatestConclusiveCheckRun`). Deliberately narrower than a
 * workflow-run rollup (`gh run list --workflow CI`) — see
 * `REQUIRED_CHECK_NAME`'s doc comment. Any failure to fetch/parse (rate
 * limit, network hiccup, check not yet reported) yields `null` —
 * "inconclusive", same fail-safe fallback the rest of this module uses.
 */
function getRequiredCheckConclusionViaGh(sha) {
  if (!sha) return null;
  try {
    const raw = execFileSync("gh", requiredCheckRunsGhArgs(sha), {
      encoding: "utf-8",
      timeout: 30_000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return selectLatestConclusiveCheckRun(parseCheckRunsJsonl(raw), REQUIRED_CHECK_NAME);
  } catch {
    return null;
  }
}

function readFlag(args, name) {
  const idx = args.indexOf(name);
  return idx !== -1 ? args[idx + 1] : null;
}

/**
 * Files (or dedupes against) the broken-main issue for `sha`. Searches for a
 * prior issue across both states — label `priority:critical`, the same
 * label `closeRecovered()` searches on — so a rerun for the same culprit
 * commit skips (still open) or reopens (previously closed) instead of
 * filing a duplicate (#3675; previously unconditional `gh issue create`).
 */
function createIssue(ghClient, args) {
  const sha = readFlag(args, "--sha");
  const pr = readFlag(args, "--pr") ?? "";

  if (!sha) {
    console.error("Missing --sha <sha>");
    process.exit(1);
  }

  const title = buildBrokenMainTitle(sha);
  const body = buildBrokenMainBody(sha, pr);

  // A failed search fails open: it must not swallow a genuine broken-main alert.
  const result = fileIssueViaGhClient(
    ghClient,
    { title, body, labels: BROKEN_MAIN_LABELS, dedupeKey: sha },
    {
      listArgs: ["--label", "priority:critical", "--state", "all", "--json", "number,title"],
      match: (issue) => extractCulpritSha(issue) === sha,
      onSearchError: (err) =>
        console.error(`[revert-watchdog] search failed, proceeding as no-match: ${err.message}`),
    }
  );

  console.log(JSON.stringify({ action: result.action, issueNumber: result.issueNumber }));
}

async function closeRecovered(ghClient, args) {
  const greenSha = readFlag(args, "--sha");

  if (!greenSha) {
    console.error("Missing --sha <green-sha>");
    process.exit(1);
  }

  const closed = await runAutoCloseWatchdog({
    listOpenIssues: async () =>
      ghClient.issue.list([
        "--label",
        "priority:critical",
        "--state",
        "open",
        "--json",
        "number,title",
      ]),
    isAncestor: async (culpritSha) => isAncestorViaGit(culpritSha, greenSha),
    closeIssue: async (number, comment) => ghClient.issue.close(number, ["--comment", comment]),
    greenSha,
    log: (msg) => console.log(`[revert-watchdog] ${msg}`),
  });

  console.log(
    `[revert-watchdog] closed ${closed.length} issue(s): ${
      closed.map((n) => `#${n}`).join(", ") || "none"
    }`
  );
}

/**
 * Files (or dedupes against) the ci-fix issue for a diff-independent `pnpm
 * audit` CI Gate failure (#3855). Mirrors createIssue()'s dedupe pattern —
 * search-by-label, then fileIssueViaGhClient() — but scoped to the `ci-fix`
 * label and matched by GHSA set instead of culprit sha (a rerun for the *same commit* would find the
 * *same* GHSA set, but a later commit hitting the same still-unfixed
 * advisory should also dedupe against it).
 */
function fileAuditCiFixIssue(ghClient, sha, ghsaIds) {
  const title = buildAuditCiFixTitle(ghsaIds);
  const body = buildAuditCiFixBody(sha, ghsaIds);
  const dedupeKey = [...ghsaIds].sort().join(",");

  const result = fileIssueViaGhClient(
    ghClient,
    { title, body, labels: ["ci-fix", COORDINATION_LABELS.READY], dedupeKey },
    {
      listArgs: ["--label", "ci-fix", "--state", "all", "--json", "number,title"],
      match: (issue) => matchesAuditCiFixGhsaSet(issue, ghsaIds),
      onSearchError: (err) =>
        console.error(
          `[revert-watchdog] ci-fix issue search failed, proceeding as no-match: ${err.message}`
        ),
    }
  );

  console.error(`[revert-watchdog] ci-fix issue: ${result.action} #${result.issueNumber}`);
}

/**
 * Resolves the baseline/blame decision for a culprit commit and prints it as
 * a single-line JSON object (`{action, reason}`) for the workflow to parse
 * with `jq`. `--sha` is the culprit commit; its parent is where the baseline
 * walk starts. `--run-id` (the failing CI run's database id) and `--pr` are
 * optional — omitting either just means the overlap check runs with no
 * evidence, which is never treated as grounds to downgrade a revert.
 *
 * When the result is diff-independent (#3855 — `result.ghsaIds` is
 * present), the returned `action` is still `"skip"` so the untouched
 * `revert-watchdog.yml` correctly suppresses both the broken-main issue and
 * the revert PR; a narrower ci-fix issue naming the GHSA(s) is filed here
 * instead, as a side effect, before printing the result.
 */
async function checkBaseline(ghClient, args) {
  const sha = readFlag(args, "--sha");
  const pr = readFlag(args, "--pr");
  const runId = readFlag(args, "--run-id");

  if (!sha) {
    console.error("Missing --sha <culprit-sha>");
    process.exit(1);
  }

  // Fetched once, shared between the overlap check's failing-test-paths and
  // the diff-independent-audit classifier's raw log — both ask about the
  // same failing run.
  let cachedLog;
  const fetchLogOnce = () => {
    if (cachedLog === undefined) cachedLog = fetchRunLogViaGh(runId);
    return cachedLog;
  };

  const result = await resolveRevertAction({
    culpritSha: sha,
    parentSha: getParentShaViaGit(sha),
    prNumber: pr,
    // Required-check-specific (#3743), not the "CI" workflow-run rollup —
    // see REQUIRED_CHECK_NAME's doc comment for why the rollup conflates
    // CI Gate with advisory jobs in the same workflow run.
    getConclusionForSha: async (candidateSha) => getRequiredCheckConclusionViaGh(candidateSha),
    getParentSha: async (candidateSha) => getParentShaViaGit(candidateSha),
    getFailingTestPaths: async () => extractFailingTestPaths(fetchLogOnce()),
    getCulpritLogText: async () => fetchLogOnce(),
    getChangedFiles: async () => {
      if (!pr) return [];
      const view = ghClient.pr.view(Number(pr), ["--json", "files"]);
      return (view?.files ?? []).map((f) => f.path);
    },
    log: (msg) => console.error(`[revert-watchdog] ${msg}`),
  });

  if (result.ghsaIds?.length) {
    fileAuditCiFixIssue(ghClient, sha, result.ghsaIds);
  }

  console.log(JSON.stringify(result));
}

/**
 * Prints the revert PR body (with its machine-readable breakage-issue link)
 * for the workflow's "Propose Revert PR" step to pass to `gh pr create --body`.
 * A missing `--issue` (both issue-filing attempts upstream failed) degrades
 * to the pre-#3691 unlinked body rather than aborting — this revert PR is
 * the one thing that unbreaks main, and a missing link only means it won't
 * be auto-closed later, not that it shouldn't be opened at all.
 */
function revertPrBody(args) {
  const pr = readFlag(args, "--pr");
  const issue = readFlag(args, "--issue");

  if (!pr) {
    console.error("Missing --pr <culprit-pr-number>");
    process.exit(1);
  }

  if (!issue) {
    console.log(`Automatically proposed revert of #${pr} due to CI failure on main.`);
    return;
  }

  console.log(buildRevertPrBody(pr, issue));
}

/**
 * Auto-closes open revert PRs (opened by "Propose Revert PR" above) whose
 * breakage issue has since closed and whose base branch (main) is green at
 * `--sha`. See `runCloseStaleRevertPrs` for the decision logic.
 */
async function closeStaleReverts(ghClient, args) {
  const mainSha = readFlag(args, "--sha");

  if (!mainSha) {
    console.error("Missing --sha <main-sha>");
    process.exit(1);
  }

  const closed = await runCloseStaleRevertPrs({
    listOpenRevertPrs: async () =>
      ghClient.pr.list([
        "--search",
        "revert: in:title",
        "--state",
        "open",
        "--json",
        "number,title,body,labels",
      ]),
    getIssueState: async (issueNumber) => {
      try {
        const view = ghClient.issue.view(issueNumber, ["--json", "state"]);
        return typeof view?.state === "string" ? view.state.toLowerCase() : null;
      } catch {
        // gh transient failure or deleted issue — treated as inconclusive,
        // same fail-safe fallback as checkBaseline's getConclusionForSha.
        return null;
      }
    },
    getMainConclusion: async (sha) => {
      try {
        const runs = ghClient.workflow.runs([
          "--commit",
          sha,
          "--workflow",
          "CI",
          "--json",
          "conclusion",
        ]);
        return runs[0]?.conclusion ?? null;
      } catch {
        return null;
      }
    },
    closePr: async (number, comment) => ghClient.pr.close(number, ["--comment", comment]),
    mainSha,
    log: (msg) => console.log(`[revert-watchdog] ${msg}`),
  });

  console.log(
    `[revert-watchdog] closed ${closed.length} revert PR(s): ${
      closed.map((n) => `#${n}`).join(", ") || "none"
    }`
  );
}

/** Prints the sha the revert must target (the culprit), never HEAD. */
function revertTarget(args) {
  try {
    console.log(resolveRevertTarget({ culpritSha: readFlag(args, "--sha") }));
  } catch (err) {
    console.error(`[revert-watchdog] ${err.message}`);
    process.exit(1);
  }
}

/** REST-only (no GraphQL): reopen issues closed by the reverted culprit PR. */
async function reopenCulpritIssues(args) {
  const number = Number(readFlag(args, "--pr"));
  if (!number) {
    console.error("Missing --pr <revert-pr-number>");
    process.exit(1);
  }
  const api = (...a) => JSON.parse(execFileSync("gh", ["api", ...a], { encoding: "utf-8" }));
  const pr = api(`repos/{owner}/{repo}/pulls/${number}`);
  const reopened = await runReopenOnRevertMerge({
    revertPr: { number, merged: pr.merged === true, title: pr.title },
    getCulpritPr: async (n) => api(`repos/{owner}/{repo}/pulls/${n}`),
    getIssue: async (n) => {
      try {
        const issue = api(`repos/{owner}/{repo}/issues/${n}`);
        const events = api(`repos/{owner}/{repo}/issues/${n}/events?per_page=100`);
        const closedEvent = [...events].reverse().find((e) => e.event === "closed");
        return {
          number: n,
          state: issue.state,
          state_reason: issue.state_reason ?? null,
          closedByCommit: closedEvent?.commit_id ?? null,
          labels: (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name)),
        };
      } catch {
        return null;
      }
    },
    reopenIssue: async (n, comment, { markReady }) => {
      execFileSync(
        "gh",
        [
          "api",
          "-X",
          "POST",
          `repos/{owner}/{repo}/issues/${n}/comments`,
          "-f",
          `body=${AUTOMATION_MARKER}\n${comment}`,
        ],
        { stdio: "ignore" }
      );
      if (markReady) {
        execFileSync(
          "gh",
          ["api", "-X", "POST", `repos/{owner}/{repo}/issues/${n}/labels`, "-f", "labels[]=ready"],
          { stdio: "ignore" }
        );
      }
      execFileSync(
        "gh",
        ["api", "-X", "PATCH", `repos/{owner}/{repo}/issues/${n}`, "-f", "state=open"],
        { stdio: "ignore" }
      );
    },
  });
  process.stdout.write(
    `[revert-watchdog] reopened ${reopened.map((n) => `#${n}`).join(", ") || "none"}\n`
  );
}

/**
 * Asks for one more `deploy-services.yml` run when CI's re-run went green
 * after the deploy had already read the failed attempt. REST only.
 */
function redispatchStrandedDeploy(args) {
  const headSha = readFlag(args, "--sha");
  const api = (path) =>
    JSON.parse(
      execFileSync("gh", ["api", path], { encoding: "utf-8", stdio: ["ignore", "pipe", "inherit"] })
    );

  let mainHeadSha = null;
  let deployRuns = [];
  try {
    mainHeadSha = api("repos/{owner}/{repo}/git/ref/heads/main")?.object?.sha ?? null;
    deployRuns = (
      api(
        `repos/{owner}/{repo}/actions/workflows/deploy-services.yml/runs?head_sha=${headSha}&per_page=30`
      )?.workflow_runs ?? []
    ).map((run) => ({ status: run.status, conclusion: run.conclusion }));
  } catch (err) {
    // An unreadable sha or run list leaves the decision fail-closed below,
    // which asks for nothing rather than guessing a deploy is needed.
    console.error(`[revert-watchdog] could not read deploy state: ${err.message}`);
  }

  const decision = decideStrandedDeployRedispatch({
    ciConclusion: readFlag(args, "--conclusion"),
    ciRunAttempt: readFlag(args, "--run-attempt"),
    headSha,
    mainHeadSha,
    deployRuns,
  });

  if (!decision.dispatch) {
    process.stdout.write(`[revert-watchdog] no stranded deploy: ${decision.reason}\n`);
    return;
  }

  execFileSync(
    "gh",
    [
      "api",
      "-X",
      "POST",
      "repos/{owner}/{repo}/actions/workflows/deploy-services.yml/dispatches",
      "-f",
      "ref=main",
    ],
    { stdio: "inherit" }
  );
  process.stdout.write(`[revert-watchdog] re-dispatched Deploy Services: ${decision.reason}\n`);
}

/** Prints `{action, reason}` for a finished revert attempt. */
function classifyRevert(args) {
  const exitCode = Number(readFlag(args, "--exit-code"));
  const changedFileCount = Number(readFlag(args, "--changed-files"));
  console.log(JSON.stringify(classifyRevertAttempt({ exitCode, changedFileCount })));
}

async function main() {
  const [subcommand, ...rest] = process.argv.slice(2);
  const ghClient = createGhClient();

  if (subcommand === "create-issue") {
    createIssue(ghClient, rest);
  } else if (subcommand === "close-recovered") {
    await closeRecovered(ghClient, rest);
  } else if (subcommand === "check-baseline") {
    await checkBaseline(ghClient, rest);
  } else if (subcommand === "revert-pr-body") {
    revertPrBody(rest);
  } else if (subcommand === "close-stale-reverts") {
    await closeStaleReverts(ghClient, rest);
  } else if (subcommand === "revert-target") {
    revertTarget(rest);
  } else if (subcommand === "classify-revert") {
    classifyRevert(rest);
  } else if (subcommand === "reopen-culprit-issues") {
    await reopenCulpritIssues(rest);
  } else if (subcommand === "redispatch-stranded-deploy") {
    redispatchStrandedDeploy(rest);
  } else {
    console.error(
      "Usage: revert-watchdog.mjs <create-issue|close-recovered|check-baseline|revert-pr-body|close-stale-reverts|revert-target|classify-revert|reopen-culprit-issues|redispatch-stranded-deploy> [...args]"
    );
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[revert-watchdog] Error: ${err.message}`);
    process.exit(1);
  });
}
