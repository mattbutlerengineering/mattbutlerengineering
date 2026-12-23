#!/usr/bin/env node

/**
 * visual-diff-refs.mjs — the ref namespace that carries visual-regression
 * diff images, plus the retention rule that bounds it.
 *
 * Every run of the `visual` job in `.github/workflows/rialto-web-e2e.yml`
 * that has images to show publishes them as ONE orphan commit on a ref only
 * that run and suite names:
 * `visual-diffs/pr-<N>/<suite>/run-<run_id>-attempt-<run_attempt>`.
 * The attempt is part of the name because GitHub keeps `GITHUB_RUN_ID` stable
 * across "Re-run failed jobs" and increments `GITHUB_RUN_ATTEMPT` — and two
 * attempts build two different orphan commits even from a byte-identical tree
 * (`commit-tree` stamps the committer time), so a name carrying only the run
 * id makes the re-run's push a non-fast-forward. Nothing ever overwrites a
 * ref, so there is no read-modify-write cycle and therefore no lost-update
 * race — concurrency is handled by not sharing state. `--force` is never used
 * and must not be introduced.
 *
 * The published comment addresses its images by **commit SHA**, never by ref
 * name, so the ref exists only to keep the commit reachable. That is what
 * makes retention the whole storage design: see `selectRefsToDelete`.
 *
 * Shaped after `scripts/branch-cleanup.mjs` — pure exported predicates, one
 * impure `main()`, unit tests over the predicates only
 * (`scripts/__tests__/visual-diff-refs.test.mjs`).
 *
 * `main()` also sweeps the sibling `visual-baselines/**` namespace
 * (`scripts/visual-baselines.mjs`, #9696/#9703) — one ref per main push that
 * runs a visual suite, grouped and retired per suite by `planBaselineSweep`
 * below rather than per PR. `visual-baselines.mjs` imports and re-exports
 * `planBaselineSweep` and its ref-name helpers from here (this file has no
 * import from it) so its own CLI and tests keep the same public names. Both
 * sweeps share one workflow (`.github/workflows/visual-diff-ref-sweep.yml`)
 * and report separately.
 */

import { execFile, execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Maximum concurrent read-only `gh api` commit-date lookups during a sweep.
 * Keeps daily retention sweeps well under GitHub secondary rate limits while
 * avoiding the ~300 sequential round-trips observed in run 51024194796.
 */
export const COMMIT_DATE_CONCURRENCY = 8;

/**
 * Maximum number of refs deleted in a single `git push origin --delete` call.
 * Cuts the 58 sequential pushes (~65 s) seen in run 51295434909 down to 3
 * while keeping per-ref fallback cheap if one ref in a batch fails.
 */
export const DELETE_BATCH_SIZE = 25;

/**
 * Ref root. Milestone 5 of the run's breakdown probes whether a custom
 * namespace (`refs/visual-diffs/…`) is pushable under `GITHUB_TOKEN`; if it
 * is, flipping this one constant to `"refs"` is the whole change. Deliberately
 * separate from {@link REF_PREFIX} so that flip cannot disturb the prefix the
 * trigger-hygiene guard test and the sweep both key on.
 */
export const REF_ROOT = "refs/heads";

/**
 * Branch-name prefix. The trigger-hygiene guard
 * (`scripts/__tests__/visual-diff-ref-trigger-safety.test.mjs`) asserts no
 * `push:` filter in `.github/workflows/` can match it — a ref under this
 * prefix must never start a CI run.
 */
export const REF_PREFIX = "visual-diffs";

/**
 * A suite name: lowercase, one path segment, and never `run-…` so it cannot be
 * mistaken for the ordinal segment that follows it.
 */
const SUITE_PATTERN = /^(?!run-)[a-z][a-z0-9-]*$/;

const REF_NAME_PATTERN = new RegExp(
  `^${REF_PREFIX}/pr-(\\d+)/((?!run-)[a-z][a-z0-9-]*)/run-(\\d+)-attempt-(\\d+)$`
);

/**
 * The pre-suite form. Only rialto-web published before the suite joined the
 * name, so a legacy ref parses as rialto-web's and the sweep can still retire it.
 */
const LEGACY_REF_NAME_PATTERN = new RegExp(`^${REF_PREFIX}/pr-(\\d+)/run-(\\d+)-attempt-(\\d+)$`);
const LEGACY_SUITE = "rialto-web";

/**
 * Pure: the ref name for one suite's images in one run ATTEMPT.
 *
 * The attempt is not decoration. `GITHUB_RUN_ID` is stable across a re-run and
 * `GITHUB_RUN_ATTEMPT` is what increments, so omitting it points attempt 2 at
 * the ref attempt 1 already created — a non-fast-forward push that `--force`
 * is forbidden to resolve, which fails the publisher and strands SC-4.
 *
 * The suite is not decoration either: `apps-visual.yml` publishes marketing
 * and hospitality from one workflow run, so both share the run ordinal, and a
 * name without the suite sends two different orphan commits at one ref. It is
 * required — a missing suite throws rather than fall back to a shared name.
 *
 * @param {{prNumber: number|string, runId: number|string,
 *          runAttempt: number|string, suite: string}} input
 * @returns {string} e.g. `visual-diffs/pr-4567/marketing/run-32873184619-attempt-1`
 */
export function buildRefName({ prNumber, runId, runAttempt, suite }) {
  if (typeof suite !== "string" || !SUITE_PATTERN.test(suite)) {
    throw new Error(`buildRefName: invalid suite ${JSON.stringify(suite)}`);
  }
  return `${REF_PREFIX}/pr-${prNumber}/${suite}/run-${runId}-attempt-${runAttempt}`;
}

/**
 * Pure: the fully-qualified ref a push targets, i.e. the right-hand side of
 * `git push origin <sha>:<fullRef>`.
 *
 * @param {string} refName A name produced by {@link buildRefName}.
 * @returns {string}
 */
export function fullRef(refName) {
  return `${REF_ROOT}/${refName}`;
}

/**
 * Pure: the inverse of {@link buildRefName}.
 *
 * Returns `null` — never throws — for anything that is not exactly one of our
 * ref names, including `main`, the bare prefix, a trailing-slash variant, and
 * a fully-qualified `refs/heads/…` form (callers strip the root first). The
 * sweep treats an unparsable name as never-deletable, so `null` is the
 * fail-safe answer and must stay cheap to reach.
 *
 * Both ordinals are matched as digits only, and that strictness is the whole
 * point. The earlier `run-([0-9A-Za-z._-]+)` admitted `run-abc`, whose
 * `Number()` is `NaN`; the retention keep-clause then compared `NaN === NaN`,
 * decided the ref was not the newest, and DELETED the only ref of an open pull
 * request. An ordinal that cannot be ordered must not be parsed at all.
 *
 * @param {unknown} refName
 * @returns {{prNumber: number, runId: number, runAttempt: number, suite: string} | null}
 */
export function parseRefName(refName) {
  if (typeof refName !== "string") return null;
  const match = REF_NAME_PATTERN.exec(refName);
  if (match) {
    return {
      prNumber: Number(match[1]),
      runId: Number(match[3]),
      runAttempt: Number(match[4]),
      suite: match[2],
    };
  }
  const legacy = LEGACY_REF_NAME_PATTERN.exec(refName);
  if (!legacy) return null;
  return {
    prNumber: Number(legacy[1]),
    runId: Number(legacy[2]),
    runAttempt: Number(legacy[3]),
    suite: LEGACY_SUITE,
  };
}

// ---------------------------------------------------------------------------
// Retention. The rule IS the storage design: reachability is what keeps a
// standing comment's images alive, so nothing else may decide what is deleted.
// ---------------------------------------------------------------------------

/**
 * A ref younger than this may still belong to a run in flight, whose comment
 * has not been written yet.
 */
export const MIN_AGE_HOURS = 24;

/**
 * Hours since `committedAt`, or `null` when it cannot be dated.
 *
 * The type guard is load-bearing, not defensive noise: `new Date(null)` and
 * `new Date(0)` are the UNIX epoch — finite, ~57 years old — so without it a
 * ref whose commit lookup failed reads as ancient and gets DELETED, the exact
 * opposite of the fail-safe direction this rule promises. Only a non-empty
 * string is ever a date here; everything else is "unknown", which retains.
 */
export function ageHours(committedAt, now) {
  if (typeof committedAt !== "string" || committedAt.trim() === "") return null;
  const then = new Date(committedAt).getTime();
  if (!Number.isFinite(then)) return null;
  return (now.getTime() - then) / 3_600_000;
}

// ---------------------------------------------------------------------------
// The visual-baselines/ namespace (#9696/#9703). Lives here, not in
// visual-baselines.mjs, so that file's `buildOrphanCommit` import (transitively
// reaching this one through publish-visual-diffs.mjs) never closes a cycle
// back to here — `visual-baselines.mjs` imports and re-exports these names
// instead of defining them, so its own public API is unchanged.
// ---------------------------------------------------------------------------

/** Branch-name prefix. Must never match a workflow `push:` filter
 * (`visual-diff-ref-trigger-safety.test.mjs` checks this namespace too). */
export const BASELINE_PREFIX = "visual-baselines";

/** How many first-parent ancestors of the base a PR searches. */
export const DEFAULT_DEPTH = 50;

const BASELINE_SUITE_PATTERN = /^[a-z][a-z0-9-]*$/;
const BASELINE_SHA_PATTERN = /^[0-9a-f]{40}$/;
const BASELINE_REF_NAME_PATTERN = new RegExp(
  `^${BASELINE_PREFIX}/([a-z][a-z0-9-]*)/([0-9a-f]{40})$`
);

/** @returns {string} `visual-baselines/<suite>/<sha>` */
export function buildBaselineRefName({ suite, sha }) {
  if (!BASELINE_SUITE_PATTERN.test(suite ?? "")) throw new Error(`invalid suite: ${suite}`);
  if (!BASELINE_SHA_PATTERN.test(sha ?? "")) {
    throw new Error(`invalid sha (need 40 hex chars): ${sha}`);
  }
  return `${BASELINE_PREFIX}/${suite}/${sha}`;
}

/** @returns {{suite: string, sha: string} | null} */
export function parseBaselineRefName(name) {
  const match = BASELINE_REF_NAME_PATTERN.exec(name ?? "");
  return match ? { suite: match[1], sha: match[2] } : null;
}

/**
 * Pure: the keep/delete verdict for the visual-baselines/ namespace — the
 * retention #9696 left unwired.
 *
 * Mirrors {@link planRefSweep}'s shape ({toDelete, retained}, one verdict per
 * ref, every entry carrying a `reason`), but groups per SUITE rather than per
 * PR: a baseline ref carries no PR, only a suite and the main commit it was
 * published for. A PR only ever READS this namespace (`fetchBaseline` /
 * `pickBaseline` in `visual-baselines.mjs`, searching `depth` first-parent
 * ancestors), so a ref beyond rank `keep` can never be picked by one and is
 * safe to retire.
 *
 * Both overrides are decided BEFORE ranking, so neither one occupies a `keep`
 * slot or displaces an older, dated ref out of them:
 *   - a ref younger than `minAgeHours` — its publish may still be in flight;
 *   - a ref whose date is unreadable — failing to date it must never be read
 *     as a reason to delete it, the same rule {@link planRefSweep} enforces.
 *
 * A name {@link parseBaselineRefName} cannot read is never selected, same
 * fail-safe direction as the other namespace.
 *
 * @param {{refs?: Array<{name:string, committedAt:string|null}>, now?: Date,
 *          keep?: number, minAgeHours?: number}} input
 * @returns {{toDelete: Array<object>, retained: Array<object>}}
 */
export function planBaselineSweep({
  refs,
  now = new Date(),
  keep = DEFAULT_DEPTH,
  minAgeHours = MIN_AGE_HOURS,
}) {
  const bySuite = new Map();
  const retained = [];

  for (const refEntry of refs ?? []) {
    const parsed = parseBaselineRefName(refEntry.name);
    if (parsed === null) {
      retained.push({ ...refEntry, reason: "unparsable" });
      continue;
    }

    const age = ageHours(refEntry.committedAt, now);
    if (age === null) {
      retained.push({ ...refEntry, ...parsed, reason: "undated" });
      continue;
    }
    if (age < minAgeHours) {
      retained.push({ ...refEntry, ...parsed, reason: "too-recent" });
      continue;
    }

    const group = bySuite.get(parsed.suite) ?? [];
    group.push({ ref: refEntry, parsed, age });
    bySuite.set(parsed.suite, group);
  }

  const toDelete = [];
  for (const group of bySuite.values()) {
    group.sort((a, b) => a.age - b.age); // newest (smallest age) first
    group.forEach(({ ref: refEntry, parsed }, index) => {
      const verdict = { ...refEntry, ...parsed };
      if (index < keep) {
        retained.push({ ...verdict, reason: "newest" });
      } else {
        toDelete.push({ ...verdict, reason: "old" });
      }
    });
  }

  return { toDelete, retained };
}

/** Pure: is ordinal `a` strictly newer than ordinal `b`? Tuple-lexicographic
 * on `[run_id, run_attempt]`, the same ordering `decideCommentAction` uses. */
function isNewerOrdinal(a, b) {
  if (a.runId !== b.runId) return a.runId > b.runId;
  return a.runAttempt > b.runAttempt;
}

/** The retention group: each suite keeps its own standing comment per PR. */
const groupKey = (parsed) => `${parsed.prNumber}|${parsed.suite}`;

/**
 * Pure: newest `[run_id, run_attempt]` ordinal seen per (PR number, suite).
 *
 * The tuple, not the run id alone: a re-run keeps the run id and increments the
 * attempt, so two refs of one re-run PR share a run id and a run-id-only
 * comparison cannot tell the live one from the superseded one. Per suite, not
 * per PR: each suite has its own standing comment, so marketing's newest ref
 * stays live even when hospitality has published in a later run.
 */
function newestOrdinalByPr(parsedRefs) {
  const newest = new Map();
  for (const { parsed } of parsedRefs) {
    const current = newest.get(groupKey(parsed));
    if (current === undefined || isNewerOrdinal(parsed, current)) {
      newest.set(groupKey(parsed), { runId: parsed.runId, runAttempt: parsed.runAttempt });
    }
  }
  return newest;
}

/**
 * Pure: the full keep/delete plan, one verdict per ref.
 *
 * Three clauses, each with the thing it protects:
 *   1. KEEP the newest ref of each suite on each *open* PR — it is what that
 *      suite's standing comment on the PR points at. (A flat age floor was the alternative and loses on
 *      correctness: a PR open longer than the floor would have its own images
 *      deleted out from under a live comment, breaking SC-3.)
 *   2. KEEP any ref younger than `minAgeHours` — its run may still be in flight.
 *   3. DELETE everything else — superseded runs on open PRs, and every ref of
 *      every closed or merged PR.
 *
 * A ref name `parseRefName` cannot read is never selected: an unrecognized ref
 * is somebody else's, and the fail-safe direction is to leave it alone.
 *
 * Growth is therefore bounded by *(open PRs + one day of churn)*.
 *
 * @param {{refs?: Array<{name:string, committedAt:string}>,
 *          openPrNumbers?: Array<number|string>, now?: Date, minAgeHours?: number}} input
 * @returns {{toDelete: Array<object>, retained: Array<object>}}
 */
export function planRefSweep({
  refs,
  openPrNumbers,
  now = new Date(),
  minAgeHours = MIN_AGE_HOURS,
}) {
  const open = new Set((openPrNumbers ?? []).map(Number));

  const parsedRefs = [];
  const retained = [];

  for (const ref of refs ?? []) {
    const parsed = parseRefName(ref.name);
    if (parsed === null) {
      retained.push({ ...ref, reason: "unparsable" });
      continue;
    }
    parsedRefs.push({ ref, parsed });
  }

  const newest = newestOrdinalByPr(parsedRefs);
  const toDelete = [];

  for (const { ref, parsed } of parsedRefs) {
    const age = ageHours(ref.committedAt, now);
    const newestForPr = newest.get(groupKey(parsed));
    const isNewestOnOpenPr =
      open.has(parsed.prNumber) &&
      newestForPr !== undefined &&
      newestForPr.runId === parsed.runId &&
      newestForPr.runAttempt === parsed.runAttempt;

    if (isNewestOnOpenPr) {
      retained.push({ ...ref, ...parsed, reason: "newest-on-open-pr" });
    } else if (age === null || age < minAgeHours) {
      retained.push({ ...ref, ...parsed, reason: age === null ? "undated" : "too-recent" });
    } else {
      toDelete.push({
        ...ref,
        ...parsed,
        reason: open.has(parsed.prNumber) ? "superseded-on-open-pr" : "closed-pr",
      });
    }
  }

  return { toDelete, retained };
}

/**
 * Pure: the refs the sweep may delete. See {@link planRefSweep} for the rule.
 *
 * @param {{refs?: Array<{name:string, committedAt:string}>,
 *          openPrNumbers?: Array<number|string>, now?: Date, minAgeHours?: number}} input
 * @returns {Array<object>}
 */
export function selectRefsToDelete(input) {
  return planRefSweep(input).toDelete;
}

// ---------------------------------------------------------------------------
// CLI orchestration — side effects live below; everything above is pure.
// ---------------------------------------------------------------------------

/**
 * Pure: is this a dry run?
 *
 * Dry unless `DRY_RUN` is exactly `"false"`. Deliberately not
 * `=== "true"` (`branch-cleanup.mjs`'s spelling): a typo, an empty string, or
 * `FALSE` must land on the harmless side, and the only way to delete is to say
 * so exactly.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {boolean}
 */
export function resolveDryRun(env = process.env) {
  return (env.DRY_RUN ?? "true") !== "false";
}

/** Every ref under `prefix`, as `{ name, sha }`. */
function listRemoteRefs(prefix) {
  const raw = execFileSync("git", ["ls-remote", "--heads", "origin", `${REF_ROOT}/${prefix}/*`], {
    encoding: "utf8",
  });
  const rootPrefix = `${REF_ROOT}/`;
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [sha, ref] = line.split(/\s+/);
      return { sha, name: ref.startsWith(rootPrefix) ? ref.slice(rootPrefix.length) : ref };
    });
}

/**
 * Pure: map `items` through async `fn` with at most `concurrency` calls in
 * flight, preserving input ordering.
 *
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export async function mapWithConcurrency(items, concurrency, fn) {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.trunc(concurrency) || 1, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await fn(items[current], current);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

/**
 * The commit's own timestamp, read from the git database endpoint rather than
 * fetched — the sweep has no use for the images, and a shallow checkout has no
 * objects to read `git log` from.
 *
 * An unreadable date returns `null`, which `planRefSweep` retains as
 * `undated`. Failing to date a ref must never be a reason to delete it.
 */
async function commitDate(repo, sha) {
  try {
    const { stdout } = await execFileAsync(
      "gh",
      ["api", `repos/${repo}/git/commits/${sha}`, "--jq", ".committer.date"],
      {
        encoding: "utf8",
      }
    );
    return stdout.trim();
  } catch {
    return null;
  }
}

/** Every ref under `prefix`, dated for a sweep plan to judge. */
async function datedRefs(prefix, repo) {
  const refs = listRemoteRefs(prefix);
  return mapWithConcurrency(refs, COMMIT_DATE_CONCURRENCY, async (ref) => ({
    ...ref,
    committedAt: await commitDate(repo, ref.sha),
  }));
}

/** Numbers of every currently-open pull request. */
function listOpenPrNumbers() {
  const raw = execFileSync(
    "gh",
    ["pr", "list", "--state", "open", "--json", "number", "--limit", "500", "--jq", ".[].number"],
    { encoding: "utf8" }
  );
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map(Number);
}

/**
 * Idempotent by construction: a ref that is already gone is the state the
 * sweep wanted, so `git push --delete` failing on an absent ref is success.
 */
function deleteRef(name) {
  try {
    execFileSync("git", ["push", "origin", "--delete", `${REF_ROOT}/${name}`], {
      encoding: "utf8",
    });
    return { name, outcome: "deleted" };
  } catch (err) {
    const message = String(err.stderr ?? err.message ?? "");
    if (/remote ref does not exist|unable to delete/i.test(message)) {
      return { name, outcome: "already-absent" };
    }
    return { name, outcome: "failed", error: message.trim() };
  }
}

function deleteRefBatch(names) {
  execFileSync(
    "git",
    ["push", "origin", "--delete", ...names.map((name) => `${REF_ROOT}/${name}`)],
    { encoding: "utf8" }
  );
}

/**
 * Delete refs in bounded batches with per-ref fallback on batch failure so a
 * single rejected or already-absent ref never hides outcomes for its peers.
 *
 * @param {readonly string[]} names
 * @param {{
 *   batchSize?: number,
 *   deleteBatch?: (batch: string[]) => void,
 *   deleteSingle?: (name: string) => { name: string, outcome: string, error?: string },
 * }} [options]
 * @returns {Array<{ name: string, outcome: string, error?: string }>}
 */
export function deleteRefs(
  names,
  { batchSize = DELETE_BATCH_SIZE, deleteBatch = deleteRefBatch, deleteSingle = deleteRef } = {}
) {
  if (names.length === 0) return [];
  const size = Math.max(1, Math.trunc(batchSize) || 1);
  const outcomes = [];

  for (let i = 0; i < names.length; i += size) {
    const batch = names.slice(i, i + size);
    if (batch.length === 1) {
      outcomes.push(deleteSingle(batch[0]));
      continue;
    }
    try {
      deleteBatch(batch);
      for (const name of batch) outcomes.push({ name, outcome: "deleted" });
    } catch {
      for (const name of batch) outcomes.push(deleteSingle(name));
    }
  }

  return outcomes;
}

/**
 * Pure: the human-readable verdict for one sweep.
 *
 * A LIVE run is rendered from `outcomes` — what actually happened — and never
 * from the plan. Rendering the plan is what let this job report a clean sweep
 * it had not performed: `deleteRef`'s `{outcome:"failed"}` went to stdout only,
 * so the step summary claimed success while the refs were still on the remote.
 * A planned deletion with no matching outcome is reported as not attempted
 * rather than silently omitted.
 *
 * @param {{toDelete: Array<object>, retained: Array<object>}} plan
 * @param {boolean} dryRun
 * @param {Array<{name:string, outcome:string, error?:string}>} [outcomes]
 * @param {string} [title] Lets the caller report the visual-baselines/ sweep
 *   under its own heading, separate from the visual-diffs/ one.
 * @returns {string}
 */
export function formatSweepSummary(plan, dryRun, outcomes = [], title = "Visual diff ref sweep") {
  const byName = new Map(outcomes.map((result) => [result.name, result]));
  const failures = outcomes.filter((result) => result.outcome === "failed");

  const lines = [
    `=== ${title} ===`,
    `Mode: ${dryRun ? "DRY RUN" : "LIVE"}`,
    `Refs seen: ${plan.toDelete.length + plan.retained.length}`,
    `Eligible for deletion: ${plan.toDelete.length}`,
  ];
  if (!dryRun) lines.push(`Failed deletions: ${failures.length}`);
  lines.push("");

  for (const ref of plan.toDelete) {
    if (dryRun) {
      lines.push(`[DRY RUN] Would delete: ${ref.name} (${ref.reason})`);
      continue;
    }
    const result = byName.get(ref.name);
    if (result === undefined) {
      lines.push(`NOT ATTEMPTED: ${ref.name} (${ref.reason})`);
    } else if (result.outcome === "failed") {
      lines.push(`FAILED to delete: ${ref.name} (${ref.reason}) — ${result.error ?? "no detail"}`);
    } else if (result.outcome === "already-absent") {
      lines.push(`Already absent: ${ref.name} (${ref.reason})`);
    } else {
      lines.push(`Deleted: ${ref.name} (${ref.reason})`);
    }
  }

  for (const ref of plan.retained) {
    lines.push(`Keeping: ${ref.name} (${ref.reason})`);
  }
  return lines.join("\n");
}

/**
 * Pure: the process exit code for one sweep's outcomes.
 *
 * Non-zero on any failed deletion. A sweep that cannot delete is the unbounded
 * growth this whole module exists to prevent, and a job that reports success
 * for it is worse than one that never ran: nothing would ever look again.
 *
 * @param {Array<{outcome:string}>} outcomes
 * @returns {number}
 */
export function sweepExitCode(outcomes) {
  return outcomes.some((result) => result.outcome === "failed") ? 1 : 0;
}

/** @returns {Promise<number>} the process exit code. */
async function main() {
  const dryRun = resolveDryRun();
  const repo = process.env.GITHUB_REPOSITORY;
  const now = new Date();

  const diffPlan = planRefSweep({
    refs: await datedRefs(REF_PREFIX, repo),
    openPrNumbers: listOpenPrNumbers(),
    now,
  });
  const baselinePlan = planBaselineSweep({ refs: await datedRefs(BASELINE_PREFIX, repo), now });

  // Delete FIRST, then report — the summary is a record of what happened, and
  // the two must not be able to disagree.
  const diffOutcomes = dryRun ? [] : deleteRefs(diffPlan.toDelete.map((ref) => ref.name));
  const baselineOutcomes = dryRun ? [] : deleteRefs(baselinePlan.toDelete.map((ref) => ref.name));

  const diffVerdict = formatSweepSummary(diffPlan, dryRun, diffOutcomes);
  const baselineVerdict = formatSweepSummary(
    baselinePlan,
    dryRun,
    baselineOutcomes,
    "Visual baseline ref sweep"
  );
  console.log(`${diffVerdict}\n\n${baselineVerdict}`);

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, `\n\`\`\`\n${diffVerdict}\n\`\`\`\n`);
    appendFileSync(summaryPath, `\n\`\`\`\n${baselineVerdict}\n\`\`\`\n`);
  }

  return sweepExitCode([...diffOutcomes, ...baselineOutcomes]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(`[visual-diff-refs] Error: ${err.message}`);
      process.exitCode = 1;
    });
}
