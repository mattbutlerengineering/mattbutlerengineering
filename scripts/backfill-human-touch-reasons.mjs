#!/usr/bin/env node
/**
 * backfill-human-touch-reasons.mjs — best-effort backfill of
 * `human_touch_reason` onto existing `metrics/queue-telemetry.jsonl` rows,
 * and re-classification of rows still stuck on the catch-all `"other"`.
 *
 * Part 3 of 4 for the original human-touch-reason-telemetry chain (proposal
 * #3805, ideation batch #3806). Part 1 (#3843) shipped the taxonomy, part 2
 * (#3844) shipped `classifyHumanTouch()`. This script is the caller that
 * decides *which* rows/commits to feed the classifier and writes the result
 * back.
 *
 * Part 4 of 5 for the classifier-widening follow-up (proposal #4324,
 * #4391-#4393 shipped new categories: lint-fixup, generated-artifact-regen,
 * ci-rerun). This script now also re-classifies rows that were already
 * written as `"other"` by an earlier, narrower classifier — the new
 * categories give some of them a specific reason. A row already carrying a
 * *specific* (non-`"other"`) reason is never touched; only `undefined` and
 * `"other"` rows are eligible for (re-)classification, and a re-classify
 * that lands on `"other"` again leaves the row unchanged.
 *
 * "Human touch" signal: author-identity comparison, same idea as
 * `isAgentPr()`'s sibling `prHasNonAuthorCommit()`, with two corrections
 * this repo's real data requires:
 *
 * 1. PR-level bot authors are reported by `gh` with an "app/" login prefix
 *    (`pr.author.login === "app/claude"`) while that same bot's *commits*
 *    carry the unprefixed login (`commit.authors[].login === "claude"`).
 *    Naive string comparison treats every commit from a bot-authored PR as
 *    a "different author" — exactly backwards. The PR author login is
 *    normalized (prefix stripped) before comparing.
 * 2. Some commits differ in author but are still not a human decision:
 *    branch-freshening merges (`Merge branch '...' into ...`,
 *    `Merge remote-tracking branch '...' into ...`) and the
 *    `regen-after-update-branch.sh` hook's fixup commit
 *    (`chore: regenerate stale artifacts`) are automation, regardless of
 *    which identity's credentials pushed them. These are excluded from
 *    consideration outright.
 *
 * A known blind spot, not worked around: commits pushed by `/implement-queue`
 * worktree workers use the operator's own local git identity, so an
 * agent-authored PR opened under that same account has *no* commit-level
 * signal to discriminate agent-vs-human by — every commit shares one login.
 * Per the identity, the row is genuinely unmatchable and is skipped, per
 * #3845's explicit "missing/unmatchable data is fine — skip silently"
 * guidance. This is a real coverage ceiling, not a bug: only PRs opened
 * through the `claude` GitHub App identity are discriminable at all.
 *
 * BEST EFFORT, NOT 100% COVERAGE: rows with no PR, an unreconciled outcome,
 * an unfetchable PR, a PR that doesn't look like an agent PR, a PR whose
 * author identity can't be determined, or a PR where no commit clears both
 * the identity and mechanical-commit checks are left untouched — no field is
 * written, existing values are never overwritten. This matches the
 * classifier's own "directional signal, not ground truth" posture.
 *
 * Idempotent: a row that already carries a *specific* `human_touch_reason`
 * is never re-fetched or rewritten. A row stuck on `"other"` is re-fetched
 * and re-classified each run, but only rewritten when the new result is a
 * specific reason — reclassifying to `"other"` again is a no-op write, so
 * re-running never changes an already-settled sink. Re-running is always
 * safe.
 *
 * Pure core (`backfillHumanTouchReasons`) with dependency injection, matching
 * `reconcile-queue-telemetry.mjs`. GitHub lookups are capped per run
 * (default 50).
 *
 * The cap is NOT a resumable cursor. Rows the classifier can't match keep
 * `human_touch_reason` undefined, so they stay eligible and the next run
 * spends its whole budget re-fetching the same leading rows — a second run
 * makes no progress at all. Observed on the real sink at 282 rows / 243
 * eligible: run 1 classified 2, run 2 classified 0 with another 50 lookups.
 * For a one-time backfill over the full history, raise the cap in one pass:
 *
 *   node scripts/backfill-human-touch-reasons.mjs --max-calls 300
 */

import { execFileSync } from "node:child_process";
import { createGhClient } from "@mbe/gh-client";
import { readTelemetryRows, updateTelemetry, telemetryPath } from "./queue-telemetry-store.mjs";
import { classifyHumanTouch } from "./classify-human-touch.mjs";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isAgentPr } from "../plugins/acmm/scripts/pr-outcomes.js";

const DEFAULT_MAX_CALLS = 50;

/** `gh` prefixes a PR-level bot author's login with "app/"; commit-level
 * author logins for that same bot do not carry the prefix. Strip it so both
 * sides compare on the same identity.
 *
 * @param {unknown} login
 * @returns {string}
 */
export function normalizeAuthorLogin(login) {
  if (typeof login !== "string") return "";
  return login.startsWith("app/") ? login.slice(4) : login;
}

const MERGE_COMMIT_RE = /^Merge (branch|pull request|remote-tracking branch) /;
const REGEN_FIXUP_MESSAGE = "chore: regenerate stale artifacts";

/** Known agent GitHub identities whose commits are never a human touch,
 * regardless of which account opened the PR. `claude` (id 81847) is the real
 * account git resolves `Claude <noreply@anthropic.com>` commit authorship
 * to — distinct from both `mattbutlerengineering` and the `claude[bot]` App
 * (id 209825114) used elsewhere in this repo. See #4603.
 *
 * @type {ReadonlySet<string>}
 */
const AGENT_AUTHOR_LOGINS = new Set(["claude", "claude[bot]"]);

/** Branch-freshening merges and the regen-fixup hook's commit are automation,
 * not a human decision, regardless of whose identity pushed them.
 *
 * @param {unknown} messageHeadline
 * @returns {boolean}
 */
export function isMechanicalCommit(messageHeadline) {
  if (typeof messageHeadline !== "string") return false;
  return MERGE_COMMIT_RE.test(messageHeadline) || messageHeadline.trim() === REGEN_FIXUP_MESSAGE;
}

/**
 * Thrown when a non-empty commit list carries no GitHub login on any commit,
 * so the identity comparison this module is built on cannot be made at all.
 *
 * Pre-#4706 that state silently "matched" commit 0: an empty `authors` array
 * never shares the PR author's login, so `!sharesAuthor` held vacuously and
 * the classifier was handed a fabricated commit. Real merged PR #3250 came
 * back as `"other"` with an empty-message `humanCommit` that way.
 */
export class UnshapedCommitsError extends Error {
  /** @param {number} commitCount */
  constructor(commitCount) {
    super(
      `cannot discriminate commit authorship: no commit carries a GitHub login ` +
        `(${commitCount} commit(s) inspected). Either the payload was never shaped ` +
        `like \`gh pr view --json commits\` (raw REST objects carry ` +
        `\`commit.author.name\`, not \`authors[].login\`), or no commit email maps ` +
        `to a GitHub account. Refusing to classify rather than matching blindly.`
    );
    this.name = "UnshapedCommitsError";
  }
}

/** Every usable GitHub login on one commit. Entries with no `login` string
 * (REST could not resolve the commit email, or the payload is unshaped) are
 * dropped, so they can never satisfy an identity comparison by accident.
 *
 * @param {{ authors?: Array<{ login?: string }|null> }} commit
 * @returns {string[]}
 */
function commitAuthorLogins(commit) {
  const authors = Array.isArray(commit?.authors) ? commit.authors : [];
  return authors.map((a) => (typeof a?.login === "string" ? a.login : "")).filter(Boolean);
}

/**
 * The first commit authored by someone other than the (normalized) PR author
 * that isn't mechanical — the closest available signal to "a human decision
 * happened here". Returns -1 when no commit qualifies (including when the PR
 * author identity itself is unknown — nothing to discriminate against).
 *
 * A commit authored by a known agent identity (`claude`, `claude[bot]`) is
 * never treated as a human touch, even when the PR itself was opened under a
 * different (human) account — see #4603.
 *
 * A commit with no resolvable author login is **skipped**, never matched: it
 * cannot be shown to differ from the PR author. When *no* commit in a
 * non-empty list is discriminable, that's a payload-shape problem rather than
 * missing data on one commit, and it throws {@link UnshapedCommitsError} —
 * see #4706.
 *
 * @param {Array<{ authors?: Array<{ login?: string }>, messageHeadline?: string }>} commits
 * @param {string} prAuthorLogin
 * @returns {number}
 * @throws {UnshapedCommitsError} When no commit carries a GitHub login.
 */
export function findHumanCommitIndex(commits, prAuthorLogin) {
  if (!prAuthorLogin) return -1;

  const logins = commits.map(commitAuthorLogins);
  if (commits.length > 0 && logins.every((l) => l.length === 0)) {
    throw new UnshapedCommitsError(commits.length);
  }

  return commits.findIndex((c, i) => {
    if (logins[i].length === 0) return false;
    const sharesAuthor = logins[i].includes(prAuthorLogin);
    const isAgentAuthored = logins[i].some((login) => AGENT_AUTHOR_LOGINS.has(login));
    return !sharesAuthor && !isAgentAuthored && !isMechanicalCommit(c.messageHeadline);
  });
}

/**
 * Best-effort CI conclusion for a commit's check runs. Returns "failure" if
 * any check run concluded failure, "success" if at least one concluded and
 * none failed, or null when nothing can be determined — never throws.
 *
 * @param {string|undefined} sha
 * @returns {string|null}
 */
function fetchCiConclusion(sha) {
  if (!sha) return null;
  try {
    const stdout = execFileSync(
      "gh",
      ["api", `repos/{owner}/{repo}/commits/${sha}/check-runs`, "--jq", ".check_runs[].conclusion"],
      { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }
    );
    const conclusions = stdout
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (conclusions.length === 0) return null;
    return conclusions.includes("failure") ? "failure" : "success";
  } catch {
    return null;
  }
}

/**
 * Default PR detail fetcher — one `gh pr view` per PR (plus, best-effort,
 * one check-runs lookup when a discriminable human commit is found).
 *
 * @param {number} prNumber
 * @param {object} [deps]
 * @param {import("@mbe/gh-client").GhClient} [deps.ghClient]
 * @param {(sha: string|undefined) => string|null} [deps.fetchCiConclusion] - Injectable for tests.
 * @returns {{ pr: { headRefName: string, labels: string[] }, humanCommit: { message: string, ciConclusion: string|null, reviewCommentsBefore: number }|null }}
 */
export function defaultFetchPrDetails(
  prNumber,
  { ghClient = createGhClient(), fetchCiConclusion: fetchCi = fetchCiConclusion } = {}
) {
  const data = ghClient.pr.view(prNumber, ["--json", "author,headRefName,labels,commits,reviews"]);
  const pr = {
    headRefName: data.headRefName,
    labels: Array.isArray(data.labels) ? data.labels.map((l) => l.name) : [],
  };
  const prAuthorLogin = normalizeAuthorLogin(data.author?.login);
  const commits = Array.isArray(data.commits) ? data.commits : [];
  const reviews = Array.isArray(data.reviews) ? data.reviews : [];

  const idx = findHumanCommitIndex(commits, prAuthorLogin);
  if (idx === -1) {
    return { pr, humanCommit: null };
  }

  const humanCommitRaw = commits[idx];
  const message = [humanCommitRaw.messageHeadline, humanCommitRaw.messageBody]
    .filter(Boolean)
    .join("\n");
  const commitMs = Date.parse(humanCommitRaw.authoredDate ?? "");
  const reviewCommentsBefore = reviews.filter((r) => {
    const t = Date.parse(r.submittedAt ?? "");
    return Number.isFinite(t) && Number.isFinite(commitMs) && t < commitMs;
  }).length;

  return {
    pr,
    humanCommit: {
      message,
      ciConclusion: fetchCi(commits[idx - 1]?.oid),
      reviewCommentsBefore,
    },
  };
}

/**
 * Resolve the human-touch reason for one PR, or `null` when the row should be
 * left unclassified — the fetch failed, the PR isn't an agent PR, or no
 * discriminable human commit exists (the "unmatchable" case). Never throws.
 *
 * Shared with `reconcile-queue-telemetry.mjs` (#4239) so the identity
 * normalization and mechanical-commit rules this file already worked out
 * against real repo data have exactly one implementation.
 *
 * @param {number} prNumber
 * @param {(prNumber: number) => { pr: object, humanCommit: object|null }} fetchPrDetails
 * @returns {string|null}
 */
export function resolveHumanTouchReason(prNumber, fetchPrDetails) {
  let details;
  try {
    details = fetchPrDetails(prNumber);
  } catch (err) {
    // Unmatchable (fetch failed, PR gone, transient gh error) — leave
    // unclassified rather than guessing. An unshaped payload is a transport
    // bug rather than absent data, so it gets a visible line instead of being
    // swallowed like a transient fetch failure (#4706).
    if (err instanceof UnshapedCommitsError) {
      process.stderr.write(`[backfill-human-touch-reasons] PR #${prNumber}: ${err.message}\n`);
    }
    return null;
  }

  if (!details?.pr || !isAgentPr(details.pr)) return null;
  // No rework commit found — no human touch occurred, nothing to classify.
  if (!details.humanCommit) return null;

  return classifyHumanTouch(details.pr, details.humanCommit);
}

/**
 * Backfill `human_touch_reason` onto rows that need it. Pure — returns new
 * row objects, never mutates the input.
 *
 * @param {Array<object>} inputRows - Parsed queue-telemetry rows.
 * @param {object} opts
 * @param {(prNumber: number) => { pr: object, humanCommit: object|null }} opts.fetchPrDetails
 * @param {number} [opts.maxCalls]
 * @returns {{ rows: Array<object>, classified: number, skipped: number, calls: number }}
 */
export function backfillHumanTouchReasons(
  inputRows,
  { fetchPrDetails, maxCalls = DEFAULT_MAX_CALLS }
) {
  let classified = 0;
  let skipped = 0;
  let calls = 0;

  const rows = inputRows.map((row) => {
    const current = row.human_touch_reason;
    // A specific (non-"other") reason is final — never re-fetched, never
    // rewritten. Only undefined and "other" rows remain eligible.
    if (current !== undefined && current !== "other") return { ...row };

    if (row.merged !== true || row.pr_number == null) {
      skipped += 1;
      return { ...row };
    }

    if (calls >= maxCalls) {
      skipped += 1;
      return { ...row };
    }
    calls += 1;

    const reason = resolveHumanTouchReason(row.pr_number, fetchPrDetails);
    // No new signal (unmatchable), or re-classification still lands on
    // "other" — nothing to write, leave the row as-is.
    if (reason === null || reason === current) {
      skipped += 1;
      return { ...row };
    }

    classified += 1;
    return { ...row, human_touch_reason: reason };
  });

  return { rows, classified, skipped, calls };
}

/**
 * Read the telemetry sink, backfill, and (unless `dryRun`) write the result
 * back. `root` is injectable so tests operate on a temp fixture, never the
 * real sink.
 *
 * @param {object} opts
 * @param {string} [opts.root]
 * @param {(prNumber: number) => object} opts.fetchPrDetails
 * @param {number} [opts.maxCalls]
 * @param {boolean} [opts.dryRun]
 * @returns {{ classified: number, skipped: number, calls: number, written: boolean }}
 */
export function runBackfill({ root, fetchPrDetails, maxCalls, dryRun = false } = {}) {
  const opts = root === undefined ? {} : { root };
  const inputRows = readTelemetryRows(opts);
  if (inputRows.length === 0) {
    return { classified: 0, skipped: 0, calls: 0, written: false };
  }

  const run = (current) => backfillHumanTouchReasons(current, { fetchPrDetails, maxCalls });
  if (dryRun) {
    const { classified, skipped, calls } = run(inputRows);
    return { classified, skipped, calls, written: false };
  }

  // The store collapses the rewrite on the row key, so it cannot add duplicates.
  const { written, result } = updateTelemetry((current) => run(current), opts);
  const { classified, skipped, calls } = result;
  return { classified, skipped, calls, written: written && classified > 0 };
}

/**
 * Parse `--max-calls <n>` out of argv. Returns undefined when absent or not a
 * positive integer, so `runBackfill` falls back to DEFAULT_MAX_CALLS rather
 * than inheriting a NaN that would compare false against every cap check.
 *
 * @param {string[]} argv
 * @returns {number|undefined}
 */
export function parseMaxCalls(argv) {
  const i = argv.indexOf("--max-calls");
  if (i === -1) return undefined;
  const value = Number(argv[i + 1]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dryRun = process.argv.includes("--dry-run");
  const { classified, skipped, calls, written } = runBackfill({
    fetchPrDetails: defaultFetchPrDetails,
    maxCalls: parseMaxCalls(process.argv),
    dryRun,
  });

  process.stdout.write(
    `[backfill-human-touch-reasons] ${classified} classified, ${skipped} skipped ` +
      `(${calls} GitHub lookups)${dryRun ? " [dry-run, not written]" : written ? " → written" : " (nothing to write)"} ` +
      `→ ${telemetryPath()}\n`
  );
}
