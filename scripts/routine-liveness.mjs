#!/usr/bin/env node
/**
 * routine-liveness.mjs — daily check that every claude.ai RemoteTrigger
 * routine actually produced its expected artifact this period (#5552).
 *
 * `mbe-weekly-improve` (Fri 7:00am PT) produced no PR on 2026-09-18. It was
 * only detectable because #5344/#5373 had just given it a required PR title
 * convention three days earlier — before that, its output was
 * indistinguishable from ordinary implement-queue traffic, and it read as
 * "unverifiable" (not "dark") for two consecutive weekly retros. This script
 * turns that mechanical, human-run retro check ("does an artifact matching
 * this routine's signature exist within its expected period?") into a daily
 * job, shortening detection from up to 7 days to one period.
 *
 * `classifyRoutineLiveness()` is a pure function of a routine's declared
 * signature + period + observed artifacts; the network lives entirely behind
 * injected callbacks in `runRoutineLivenessCheck()`, mirroring
 * `scheduled-workflow-health.mjs`'s design so the two stay easy to read
 * side by side. The list/issue queries go through `@mbe/gh-client`, which
 * falls back to the GitHub REST API when `gh` is unavailable (Claude Code
 * Remote sessions; see .claude/rules/gotchas.md § Claude Code Remote). The
 * one exception is `observe: "latest-matching-commit"`'s commit lookup, which
 * calls `gh api` (the Actions runner has it); without `gh` that routine alone
 * reads `unobserved`, never aborting the run.
 *
 * #8059: `mbe-daily-issue` was filed `dark` on 2026-11-01 despite having a
 * correctly-registered `heartbeat` signature (#7043) and a live trigger that
 * was in fact posting heartbeats. It was never a missing-signature gap —
 * `classifyHeartbeat()`'s `error -> dark` rule (by design: the routine's one
 * daily goal, closing an issue, wasn't met that run) fired correctly, because
 * the merge was blocked by the known CCR merge-permission classifier issue
 * (#6125), not by anything wrong with this file's registration. The real bug
 * found along the way: a heartbeat artifact has no `title`/`labels`, so the
 * finding body's `matched.title ?? JSON.stringify(matched.labels ?? [])`
 * fallback rendered the empty-array literal `[]` in place of the heartbeat's
 * `error` state and note — making a correctly-filed finding read as if no
 * artifact had been observed at all. `describeMatchedArtifact()` fixes the
 * display; the `error -> dark` classification itself is unchanged.
 *
 * #8551: reading this script from an environment that cannot see its own
 * inputs (Claude Code Remote: `gh` GraphQL answers HTTP 403) used to file a
 * false `dark` issue per routine. "I cannot see" is not "it is dead": a lookup
 * blocked that way now classifies every routine `unverifiable` and writes
 * nothing, and `--dry-run` prints the classification without any write.
 *
 * Usage:
 *   node scripts/routine-liveness.mjs [--dry-run]
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { append } from "./metrics-store.mjs";
import { createGhClient, COORDINATION_LABELS } from "@mbe/gh-client";
import {
  ROUTINE_MANIFEST,
  HEARTBEAT_ISSUE_NUMBER,
  PREVIOUS_HEARTBEAT_ISSUE_NUMBER,
} from "./routine-manifest.mjs";
import { issueState, parseIssueNumberFromUrl } from "./lib/issue-filing.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `createGhClient()`'s own default exec timeout is 15s. `fetchHeartbeatArtifacts()`
 * below reads every comment on the shared heartbeat log (#6211 then, 2,000+ and
 * growing ~daily) to find each heartbeat-signature routine's own lines, and that
 * read now intermittently exceeds 15s under GitHub API load — observed as
 * `spawnSync gh ETIMEDOUT` failing mbe-auditor/mbe-daily-issue/mbe-morning's
 * observation and the whole job (2026-12-16). Scoped to this script's own
 * client only, not `createExecRunner`'s shared default, so a genuinely hung
 * call elsewhere still fails at the tighter 15s.
 */
export const GH_CLIENT_TIMEOUT_MS = 45_000;

/**
 * Pure: true when `err` (or its `cause` chain) is the error `gh` prints when
 * GitHub refuses GraphQL for the whole session. The sentence is copied
 * verbatim from a real Claude Code Remote log (#8551, #6312) — the same shape
 * `@mbe/gh-client`'s transport recognizes — and anything else (401, scope 403,
 * non-HTTP failure) does not match.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
export function isGraphqlUnavailableError(err) {
  for (let cur = err, depth = 0; cur instanceof Error && depth < 5; cur = cur.cause, depth++) {
    const stderr = typeof cur.stderr === "string" ? cur.stderr : "";
    const text = `${cur.message}\n${stderr}`;
    if (/\b403\b/.test(text) && /GitHub GraphQL is not available/i.test(text)) return true;
  }
  return false;
}

/**
 * Pure: true when `artifact` matches `signature`.
 *
 * @param {{type?: "pr"|"issue", title?: string, labels?: string[]}} artifact
 * @param {import("./routine-manifest.mjs").RoutineSignature} signature
 * @returns {boolean}
 */
export function matchesSignature(artifact, signature) {
  if (!artifact || !signature) return false;

  if (signature.type === "pr-title") {
    return artifact.type === "pr" && new RegExp(signature.pattern).test(artifact.title ?? "");
  }
  if (signature.type === "heartbeat") {
    return artifact.type === "heartbeat";
  }
  if (signature.type === "issue-label") {
    return artifact.type === "issue" && (artifact.labels ?? []).includes(signature.label);
  }
  return false;
}

const HEARTBEAT_LINE_PATTERN =
  /^heartbeat: (\S+) (\d{4}-\d{2}-\d{2}) (ok|noop|throttled|error)(?: (.+))?$/;

/**
 * Pure: parses one `heartbeat: <routine> <YYYY-MM-DD> <ok|noop|throttled|error> [note]`
 * line (#6190). Returns null for anything malformed, so a stray comment on the
 * heartbeat issue can never read as a fire.
 *
 * @param {string} line
 * @returns {{routine: string, date: string, state: "ok"|"noop"|"throttled"|"error", note: string}|null}
 */
export function parseHeartbeatLine(line) {
  const match = HEARTBEAT_LINE_PATTERN.exec(String(line ?? "").trim());
  if (!match) return null;
  return { routine: match[1], date: match[2], state: match[3], note: match[4] ?? "" };
}

/**
 * #11149: a routine with `periodDays >= WEEKLY_MIN_PERIOD_DAYS` makes its whole
 * period's output in ONE fire, so `late` there means the fire did not happen and
 * `dark` (2x period) is a week away. Past this tolerance such a routine is `dark`
 * at once. 12 h, the same drift allowance as `DEFAULT_OVERDUE_TOLERANCE_HOURS` in
 * `scheduled-workflow-health.mjs` (GitHub starts scheduled runs 5-7 h late under
 * load): 7 d 40 min stays `late`, a 9-day gap files. Daily routines are untouched.
 */
export const WEEKLY_MIN_PERIOD_DAYS = 7;
export const WEEKLY_OVERDUE_TOLERANCE_HOURS = 12;

/** Pure: true when a weekly-or-slower routine's newest artifact is past period + tolerance. */
function isWeeklyMissedFire(ageMs, period) {
  return (
    period >= WEEKLY_MIN_PERIOD_DAYS &&
    ageMs > period * DAY_MS + WEEKLY_OVERDUE_TOLERANCE_HOURS * 3600000
  );
}

/** Pure: the `dark` result for a weekly routine that missed its fire. */
function weeklyMissedFireResult(artifact, ageMs, period) {
  return {
    status: "dark",
    matched: artifact,
    reason: `Missed fire: newest artifact is ${(ageMs / DAY_MS).toFixed(1)} days old, past the ${period}-day period + ${WEEKLY_OVERDUE_TOLERANCE_HOURS} h tolerance (#11149). The single fire that produces the period's output did not happen.`,
  };
}

/**
 * Pure: classifies a heartbeat-signature routine from the NEWEST heartbeat
 * only (an old `ok` never masks a newer `error`). `ok`/`noop` -> alive (a
 * routine that found nothing to do is still alive), `throttled` -> its own
 * non-dark state, `error` -> dark. Older than `periodDays` but within
 * `2 * periodDays` reads `late` (never files), beyond that `dark`.
 */
function classifyHeartbeat({ heartbeats, nowMs, periodMs, period, activatedAt }) {
  const newest = heartbeats
    .map((artifact) => ({ artifact, ageMs: nowMs - new Date(artifact.observedAt ?? "").getTime() }))
    .filter((entry) => Number.isFinite(entry.ageMs) && entry.ageMs >= 0)
    .sort((a, b) => a.ageMs - b.ageMs)[0];

  if (!newest) return noArtifactResult({ nowMs, periodMs, period, activatedAt });
  const { artifact, ageMs } = newest;
  if (ageMs > periodMs * 2) return { status: "dark", matched: artifact };
  // #8067: a fresh `error` heartbeat proves the routine RAN and reported honestly;
  // it is blocked, not dark. The 2x-period age check above still runs first.
  if (artifact.state === "error") return { status: "blocked", matched: artifact };
  if (isWeeklyMissedFire(ageMs, period)) return weeklyMissedFireResult(artifact, ageMs, period);
  if (ageMs > periodMs) return { status: "late", matched: artifact };
  return { status: artifact.state === "throttled" ? "throttled" : "alive", matched: artifact };
}

/**
 * A paused routine stays `paused` for at least this long (#14296) — a pause
 * just declared has had no chance to produce an artifact yet, and
 * re-checking it on every run would thrash during the days most pauses are
 * expected to resolve within.
 */
const PAUSED_REVERIFY_AFTER_MS = 3 * DAY_MS;

/**
 * Past this long with no artifact produced since `paused.since`, a paused
 * routine reads `dark` instead of staying silently `paused` forever (#14296:
 * a 2026-12-20..25 outage read `paused=16` the whole time because a pause
 * never expires on its own).
 */
const PAUSED_DARK_AFTER_MS = 7 * DAY_MS;

/**
 * Pure: the newest artifact matching `signature` observed at or after
 * `sinceMs` — proof the routine ran again after it was declared paused.
 * An artifact from before the pause started is the old run the pause was
 * declared in response to, not evidence of a resumption.
 */
function findArtifactSincePause(observedArtifacts, signature, sinceMs) {
  const matching = (observedArtifacts ?? [])
    .filter((artifact) => matchesSignature(artifact, signature))
    .map((artifact) => ({ artifact, observedMs: new Date(artifact.observedAt ?? "").getTime() }))
    .filter((entry) => Number.isFinite(entry.observedMs) && entry.observedMs >= sinceMs)
    .sort((a, b) => b.observedMs - a.observedMs);
  return matching[0]?.artifact ?? null;
}

/** Pure: the result when no usable artifact exists — `pending` inside the activatedAt grace, else `dark`. */
function noArtifactResult({ nowMs, periodMs, period, activatedAt }) {
  const activatedMs = activatedAt === undefined ? NaN : new Date(activatedAt).getTime();
  if (Number.isFinite(activatedMs) && nowMs - activatedMs < periodMs * 2) {
    return {
      status: "pending",
      matched: null,
      reason: `activated ${activatedAt}, younger than 2 x ${period}-day period — no run expected yet`,
    };
  }
  return { status: "dark", matched: null };
}

/**
 * Pure, network-free decision: classifies a routine's liveness from its
 * declared signature, expected period, and observed artifacts.
 *
 * - `paused` declared with no `signature` → `paused`: never observed, filed,
 *   or auto-closed. There is no artifact to check it against, so the pause
 *   is trusted indefinitely (may coexist with `unverifiable`, #6440/#6443).
 * - `paused` declared with a `signature`, `since` under 3 days old → `paused`
 *   (the #14296 grace: a pause just declared gets no immediate re-check).
 * - `paused` declared with a `signature`, `since` 3+ days old, and an
 *   artifact observed at or after `since` → `alive`: the routine resumed
 *   and the manifest's `paused` entry is stale.
 * - `paused` declared with a `signature`, `since` 7+ days old, and no
 *   artifact observed since then → `dark`: the pause itself may now be
 *   hiding a real outage (#14296), so it is observed and filed like any
 *   other dark routine instead of staying silently `paused` forever.
 * - No `signature` declared (and not paused) → `unverifiable`. Fails closed rather than
 *   silently passing — this is exactly the state `mbe-weekly-improve` sat in
 *   for two consecutive retros before it had a detectable signature.
 * - At least one matching artifact observed within `periodDays` → `alive`.
 * - Most recent matching artifact is older than `periodDays` but within
 *   `2 * periodDays` → `late` (it ran, just not on schedule).
 * - No matching artifact within `2 * periodDays` (or none at all) → `dark`.
 * - Exception: no matching artifact at all while the routine's `activatedAt`
 *   is younger than `2 * periodDays` → `pending` (files nothing). A routine
 *   created today has had no chance to fire yet; without this the checker
 *   files a false `dark` on the morning between merge and first fire. An
 *   unparseable `activatedAt` grants no grace, and without one the result is
 *   exactly what it always was.
 *
 * @param {{
 *   signature?: import("./routine-manifest.mjs").RoutineSignature,
 *   periodDays: number,
 *   observedArtifacts?: Array<{type?: string, title?: string, labels?: string[], observedAt?: string}>,
 *   now: string|number|Date,
 *   activatedAt?: string,
 *   paused?: {since: string, reason: string},
 * }} args
 * @returns {{status: "alive"|"late"|"dark"|"blocked"|"unverifiable"|"pending"|"throttled"|"paused", matched: object|null, reason?: string}}
 */
export function classifyRoutineLiveness({
  signature,
  periodDays,
  observedArtifacts = [],
  now,
  activatedAt,
  paused,
}) {
  const nowMs = new Date(now).getTime();
  if (!Number.isFinite(nowMs)) {
    throw new Error(`classifyRoutineLiveness: invalid "now": ${now}`);
  }

  // Intentionally paused (manifest `paused`): checked before the signature
  // so a paused routine with no signature never files a finding (#6440).
  // With a signature, the pause expires (#14296) — see the docblock above.
  if (paused) {
    if (!signature) {
      return { status: "paused", matched: null, reason: paused.reason };
    }
    const sinceMs = new Date(paused.since).getTime();
    if (!Number.isFinite(sinceMs) || nowMs - sinceMs < PAUSED_REVERIFY_AFTER_MS) {
      return { status: "paused", matched: null, reason: paused.reason };
    }
    const resumed = findArtifactSincePause(observedArtifacts, signature, sinceMs);
    if (resumed) {
      return {
        status: "alive",
        matched: resumed,
        reason: `paused since ${paused.since}, but produced its expected artifact since then — the manifest's \`paused\` entry is stale`,
      };
    }
    if (nowMs - sinceMs >= PAUSED_DARK_AFTER_MS) {
      return {
        status: "dark",
        matched: null,
        reason: `paused since ${paused.since}, past the ${(PAUSED_DARK_AFTER_MS / DAY_MS).toFixed(0)}-day pause expiry with no artifact produced since — the pause may be hiding an outage (#14296)`,
      };
    }
    return { status: "paused", matched: null, reason: paused.reason };
  }
  if (!signature) {
    return { status: "unverifiable", matched: null };
  }

  const period = Number.isFinite(periodDays) && periodDays > 0 ? periodDays : 1;
  const periodMs = period * DAY_MS;

  if (signature.type === "heartbeat") {
    const heartbeats = (observedArtifacts ?? []).filter((a) => matchesSignature(a, signature));
    return classifyHeartbeat({ heartbeats, nowMs, periodMs, period, activatedAt });
  }

  const matching = (observedArtifacts ?? [])
    .filter((artifact) => matchesSignature(artifact, signature))
    .map((artifact) => ({ artifact, ageMs: nowMs - new Date(artifact.observedAt ?? "").getTime() }))
    .filter((entry) => Number.isFinite(entry.ageMs) && entry.ageMs >= 0)
    .sort((a, b) => a.ageMs - b.ageMs);

  const mostRecent = matching[0];
  if (!mostRecent) return noArtifactResult({ nowMs, periodMs, period, activatedAt });
  if (mostRecent.ageMs <= periodMs) {
    return { status: "alive", matched: mostRecent.artifact };
  }
  if (mostRecent.ageMs <= periodMs * 2) {
    if (isWeeklyMissedFire(mostRecent.ageMs, period)) {
      return weeklyMissedFireResult(mostRecent.artifact, mostRecent.ageMs, period);
    }
    return { status: "late", matched: mostRecent.artifact };
  }
  return { status: "dark", matched: mostRecent.artifact };
}

/** Pure: builds the deterministic finding title so re-runs dedupe by title match. */
export function buildRoutineFindingTitle(name, status) {
  if (status === "dark") return `ci-fix: routine ${name} is dark — no expected artifact observed`;
  if (status === "blocked")
    return `ci-fix: routine ${name} reported an error heartbeat (blocked, not dark)`;
  if (status === "unverifiable")
    return `ci-fix: routine ${name} has no declared liveness signature (unverifiable)`;
  throw new Error(`buildRoutineFindingTitle: unexpected status "${status}"`);
}

const ROUTINE_FINDING_TITLE_PATTERN =
  /^ci-fix: routine (\S+) (?:is dark|reported an error heartbeat|has no declared liveness signature)/;

/** Pure: extracts the routine name a finding issue was filed for, from its title. */
export function extractRoutineNameFromIssueTitle(issue) {
  const match = ROUTINE_FINDING_TITLE_PATTERN.exec(issue?.title ?? "");
  return match ? match[1] : null;
}

/**
 * Pure: extracts which status ("dark" or "unverifiable") a finding issue was
 * originally filed for, from its title. Used by `decideIssueTransition` to
 * tell a genuine dark→alive recovery (auto-closeable) from an unverifiable
 * finding (never auto-closed by a signature flip alone — see #5817).
 *
 * @param {{title?: string}} issue
 * @returns {"dark" | "blocked" | "unverifiable" | null}
 */
export function extractRoutineFindingStatusFromTitle(issue) {
  const title = issue?.title ?? "";
  if (!ROUTINE_FINDING_TITLE_PATTERN.test(title)) return null;
  if (title.includes("has no declared liveness signature")) return "unverifiable";
  return title.includes("reported an error heartbeat") ? "blocked" : "dark";
}

/**
 * Pure: finds a prior finding issue (candidate object) for `routineName`
 * among candidate issues (any state).
 *
 * @param {Array<{number: number, title: string}>} candidates
 * @param {string} routineName
 * @returns {{number: number, title: string} | null}
 */
export function findPriorRoutineFindingCandidate(candidates, routineName) {
  const matches = (candidates ?? []).filter(
    (issue) => extractRoutineNameFromIssueTitle(issue) === routineName
  );
  // Prefer a still-open issue (no `closedAt`) so dedupe never loses sight of a
  // live tracker; otherwise the most recently closed one drives the cooldown.
  // `gh issue list --json closedAt` reports an open issue as the zero time (0001-...).
  const open = matches.find((issue) => !issue.closedAt || issue.closedAt.startsWith("0001-"));
  if (open) return open;
  const byClosedAtDesc = [...matches].sort(
    (a, b) => new Date(b.closedAt).getTime() - new Date(a.closedAt).getTime()
  );
  return byClosedAtDesc[0] ?? null;
}

/**
 * A finding closed NOT_PLANNED suppresses a fresh one for this long. Six findings
 * for one routine were filed in one day and closed NOT_PLANNED (#9072); a routine
 * that is still dark after a human declined its issue is not a new incident each
 * run. A completed close (recovery or a fix) does not suppress anything.
 */
export const FINDING_COOLDOWN_DAYS = 14;

/** Label on finding issues. Not `ci-fix`: these are routine-fleet signals, not CI failures (#9072). */
export const FINDING_LABEL = "auto-health";

/**
 * Pure decision: given a routine's classified liveness status and any
 * existing tracking issue found for it, decides whether to create a fresh
 * issue, skip (already tracked), close a recovered routine's issue, or do
 * nothing.
 *
 * Never reopens a closed issue — a closed finding was either resolved by a
 * human or auto-closed by this check on recovery, and either way a fresh
 * occurrence is a new incident with its own record, not a reopen of the old
 * one (#5817).
 *
 * `existingIssue.filedStatus` is which status the issue was ORIGINALLY filed
 * for. Only a genuine dark→alive recovery closes automatically: an
 * `unverifiable` finding stays open until a human gives its routine a
 * detectable signature — that's #5748's job, not this check's — so an
 * `alive` routine with an open *unverifiable* tracking issue is a no-op here.
 *
 * @param {{
 *   status: "alive"|"late"|"dark"|"unverifiable",
 *   existingIssue: {number: number, state: "open"|"closed"|"missing", filedStatus?: "dark"|"unverifiable"|null, closedAt?: string, stateReason?: string} | null,
 * }} args
 * @returns {{action: "create"} | {action: "cooldown", issueNumber: number} | {action: "skip", issueNumber: number} | {action: "close", issueNumber: number} | {action: "no-op"}}
 */
export function decideIssueTransition({
  status,
  existingIssue,
  now,
  cooldownDays = FINDING_COOLDOWN_DAYS,
}) {
  if (status === "dark" || status === "blocked" || status === "unverifiable") {
    if (!existingIssue || existingIssue.state === "missing") {
      return { action: "create" };
    }
    if (existingIssue.state === "open") {
      return { action: "skip", issueNumber: existingIssue.number };
    }
    // Closed NOT_PLANNED by a human: inside the cooldown a recurrence is the same noise, not a
    // new incident. Any other close (this script's own `--reason completed` recovery close, or a
    // human fix) says the routine was fine, so going dark again is a recurrence worth a tracker.
    if (existingIssue.stateReason !== "NOT_PLANNED") return { action: "create" };
    const closedMs = existingIssue.closedAt ? new Date(existingIssue.closedAt).getTime() : NaN;
    const nowMs = now === undefined ? NaN : new Date(now).getTime();
    if (
      Number.isFinite(closedMs) &&
      Number.isFinite(nowMs) &&
      nowMs - closedMs < cooldownDays * 86400000
    ) {
      return { action: "cooldown", issueNumber: existingIssue.number };
    }
    return { action: "create" };
  }

  if (
    status === "alive" &&
    existingIssue?.state === "open" &&
    (existingIssue.filedStatus === "dark" || existingIssue.filedStatus === "blocked")
  ) {
    return { action: "close", issueNumber: existingIssue.number };
  }

  return { action: "no-op" };
}

/**
 * Pure: a human-readable label for one matched artifact. A `pr-title`/
 * `issue-label` artifact carries a `title` or `labels`; a `heartbeat`
 * artifact carries neither — rendering it via the same `title ?? labels`
 * fallback produces the empty-array literal `[]`, which reads as "no
 * artifact found" even when a real, substantive heartbeat matched (#8059).
 */
function describeMatchedArtifact(matched) {
  if (matched.type === "heartbeat") {
    return `heartbeat: ${matched.state}${matched.note ? ` — ${matched.note}` : ""}`;
  }
  return matched.title ?? JSON.stringify(matched.labels ?? []);
}

/** Pure: builds the issue body describing why a routine was flagged. */
export function buildRoutineFindingBody({ name, triggerId, status, periodDays, reason, matched }) {
  const triggerLine = triggerId ? `**Trigger:** \`${triggerId}\`\n` : "";
  const matchedLine = matched
    ? `\n**Most recent matching artifact:** ${describeMatchedArtifact(matched)} (${matched.observedAt})\n`
    : "";
  const reasonLine = reason ? `\n${reason}\n` : "";

  const summary =
    status === "dark" && reason?.startsWith("Missed fire")
      ? `Routine \`${name}\` missed its fire: its newest artifact is older than its ${periodDays}-day period (expected period: ${periodDays} day(s)).`
      : status === "dark"
        ? `Routine \`${name}\` produced no artifact matching its declared signature within ${periodDays * 2} days (expected period: ${periodDays} day(s)).`
        : status === "blocked"
          ? `Routine \`${name}\` ran this period but its newest heartbeat is \`error\` — it was blocked, not dark. A human needs to unblock it; no agent can fix this by re-investigating liveness.`
          : `Routine \`${name}\` has no declared liveness signature — it cannot be verified as alive or dark.`;

  return `${summary}
${triggerLine}${matchedLine}${reasonLine}
**Action Required:** investigate whether \`${name}\` actually ran this period, and — if it has no signature yet — give it a detectable PR-title or issue-label convention (see \`docs/routines/mbe-weekly-improve.md\` and #5344/#5373 for the pattern).`;
}

/**
 * Pure: builds the comment posted when auto-closing a routine's tracking
 * issue on recovery, naming the run and the artifact that proves liveness —
 * so the close is auditable, not a silent state change (#5817).
 *
 * @param {{name: string, runId?: string|number, matched: {title?: string, labels?: string[], observedAt?: string} | null}} args
 * @returns {string}
 */
export function buildRoutineRecoveryComment({ name, runId, matched }) {
  const runLine = runId
    ? `Closed automatically by run \`${runId}\`.`
    : "Closed automatically by routine-liveness.mjs.";
  const matchedLine = matched
    ? ` Observed artifact: ${describeMatchedArtifact(matched)} (${matched.observedAt}).`
    : "";

  return `\`${name}\` reports \`alive\` again — this finding's condition has cleared.\n\n${runLine}${matchedLine}`;
}

/** Pure: builds the `gh issue create` args for a routine-liveness finding. */
export function buildRoutineFindingCreateArgs(title, body, status) {
  return [
    "--title",
    title,
    "--body",
    body,
    "--label",
    FINDING_LABEL,
    "--label",
    status === "blocked" ? "ready-for-human" : COORDINATION_LABELS.READY,
  ];
}

/**
 * Orchestrates the liveness check across the manifest, with injected GitHub
 * operations (testable without the network). `outOfScope` entries are
 * skipped entirely — they're watched by a different detector
 * (scheduled-workflow-health.mjs). For every other entry: classify, look up
 * any existing tracking issue, and let `decideIssueTransition()` pick
 * create/skip/close/no-op — at most one open issue per routine, and a
 * `dark`→`alive` recovery closes it automatically (#5817).
 *
 * `searchCiFixIssues` now runs lazily and at most once per run (not once per
 * entry) — a genuinely `alive` routine needs the same candidate lookup a
 * `dark`/`unverifiable` one does, to know whether it has something to close,
 * so reusing one search keeps this from turning into N network round-trips.
 *
 * @param {{
 *   manifest: import("./routine-manifest.mjs").RoutineManifestEntry[],
 *   fetchObservedArtifacts: (entry: object) => Array<object>,
 *   now: string|number|Date,
 *   searchCiFixIssues?: () => Array<{number: number, title: string}>,
 *   getIssueState?: (issueNumber: number) => "open"|"closed"|"missing",
 *   createIssue: (title: string, body: string, labels: string[], status: string) => number,
 *   closeIssue?: (issueNumber: number, comment: string) => void,
 *   runId?: string|number,
 *   log?: (msg: string) => void,
 *   dryRun?: boolean,
 * }} deps
 * @returns {Array<{routine: string, status: string, action?: string, issueNumber?: number}>}
 */
/**
 * True when every signature-bearing routine observed ZERO candidate artifacts
 * in one run.
 *
 * `classifyRoutineLiveness` returns `dark` both when it saw artifacts and none
 * matched, and when it saw nothing at all. Those are very different facts: the
 * first is evidence about the routine, the second is the absence of evidence
 * about anything. A single routine observing nothing is ordinary (its search
 * term is unique to it, and a routine that has never run has never produced a
 * match). Every signature-bearing routine observing nothing at once is not —
 * that is one shared input failing, not N independent routines dying on the
 * same day.
 *
 * Measured on the checker's first real run (2026-09-21, run 35616408240): all
 * six signature-bearing routines were filed `dark` in one pass, while
 * `mbe-morning` had in fact produced a PR matching its regex on eight
 * consecutive days — including 23 hours earlier, comfortably inside its 1-day
 * period. See #5606.
 *
 * Same reasoning as the dedupe-search fail-closed below: a missed day is
 * recoverable, but a stream of issues blaming healthy routines trains everyone
 * to ignore this producer.
 *
 * @param {Array<{hasSignature: boolean, observedCount: number}>} observations
 * @returns {boolean}
 */
export function isObservationBlackout(observations) {
  const signed = (observations ?? []).filter((o) => o.hasSignature);
  // At least TWO independent observers must agree on seeing nothing. With one,
  // "the query is broken" and "this routine has genuinely never produced a
  // matching artifact" are the same observation, and suppressing it would
  // silently swallow the finding this checker exists to make.
  return signed.length >= 2 && signed.every((o) => o.observedCount === 0);
}

/** Routines `late` in one pass at or above which the pass is a fleet event, not N near-misses (#8941). */
export const FLEET_LATE_THRESHOLD = 3;

/** Pure: the single deterministic title of the correlated-`late` finding, so re-runs dedupe by title. */
export function buildFleetLateTitle() {
  return `ci-fix: routine fleet running late — ${FLEET_LATE_THRESHOLD}+ routines late in one pass`;
}

/** Pure: one metrics row per routine; every row of a pass shares `detected_at` so readers group by batch. */
export function buildLivenessMetricRow({ detectedAt, routine, status, matched, nowMs }) {
  const ageMs = matched?.observedAt ? nowMs - new Date(matched.observedAt).getTime() : NaN;
  return {
    detected_at: detectedAt,
    routine,
    status,
    artifact_age_hours: Number.isFinite(ageMs) ? Math.round((ageMs / 3600000) * 10) / 10 : null,
  };
}

/**
 * Runs the liveness pass, then persists one row per checked routine through
 * `recordMetric` (a quiet all-alive pass too — it is the baseline an outage rate
 * is measured against) and files ONE issue when >= FLEET_LATE_THRESHOLD routines
 * are `late` together (#8941). Per-routine classification is unchanged.
 */
export function runRoutineLivenessCheck({ recordMetric = () => {}, ...opts }) {
  const matchedBy = new Map();
  const results = runLivenessPass({ ...opts, matchedBy });
  const { now, log = () => {}, dryRun = false } = opts;
  const nowMs = new Date(now).getTime();

  for (const r of results) {
    recordMetric(
      buildLivenessMetricRow({
        detectedAt: now,
        routine: r.routine,
        status: r.status,
        matched: matchedBy.get(r.routine),
        nowMs,
      })
    );
  }

  const late = results.filter((r) => r.status === "late");
  if (late.length >= FLEET_LATE_THRESHOLD) {
    fileFleetLateFinding({ late, ...opts, log, dryRun });
  }
  return results;
}

function fileFleetLateFinding({
  late,
  searchCiFixIssues = () => [],
  getIssueState = () => "missing",
  createIssue,
  log,
  dryRun,
}) {
  const title = buildFleetLateTitle();
  let candidates;
  try {
    candidates = searchCiFixIssues();
  } catch (err) {
    log(`search for a prior fleet-late issue failed — not filing this run: ${err?.message}`);
    return;
  }
  const open = (candidates ?? []).find(
    (c) =>
      c.title === title &&
      getIssueState(c.number) !== "closed" &&
      getIssueState(c.number) !== "missing"
  );
  if (open) {
    log(`Issue #${open.number} already tracks the fleet-late event — skipping.`);
    return;
  }
  if (dryRun) {
    log(`[dry-run] would create "${title}"`);
    return;
  }
  const names = late.map((r) => r.routine).join(", ");
  const body =
    `${late.length} routines classified \`late\` (past 1x but within 2x their period) in the same ` +
    `liveness pass: ${names}.\n\nOne routine overrunning is noise; several together is a fleet ` +
    `event (#8941). Per-routine \`late\` never files.\n\nSee \`metrics/routine-liveness.jsonl\` ` +
    `for the per-routine rows of this pass.`;
  createIssue(title, body, [FINDING_LABEL, COORDINATION_LABELS.READY], "late");
  log(`Created fleet-late issue for: ${names}.`);
}

/**
 * Whether `entry` should be observed this pass: a signature-bearing routine
 * that is not paused, or one whose pause (#14296) is old enough that it
 * might need to be reclassified `alive` or `dark` instead of trusted as-is.
 */
function needsObservation(entry, nowMs) {
  if (!entry.signature) return false;
  if (!entry.paused) return true;
  const sinceMs = new Date(entry.paused.since).getTime();
  return (
    Number.isFinite(nowMs) &&
    Number.isFinite(sinceMs) &&
    nowMs - sinceMs >= PAUSED_REVERIFY_AFTER_MS
  );
}

function runLivenessPass({
  manifest,
  fetchObservedArtifacts,
  now,
  searchCiFixIssues = () => [],
  getIssueState = () => "missing",
  createIssue,
  closeIssue = () => {},
  runId,
  log = () => {},
  dryRun = false,
  matchedBy,
}) {
  const inScope = manifest.filter((entry) => !entry.outOfScope);
  const nowMs = new Date(now).getTime();

  // Observe every routine BEFORE classifying any, so a run-wide observation
  // failure is visible as such instead of N separate "dark" verdicts.
  //
  // One routine's observation throwing must not abort the run (review N1:
  // an over-limit GraphQL query took down every routine's classification).
  // A failed observation is `unobserved` — not `dark`/`unverifiable`, whose
  // issue titles would blame the routine for the query's failure.
  const observations = inScope.map((entry) => {
    let observedArtifacts = [];
    let observeError = null;
    const observeThisEntry = needsObservation(entry, nowMs);
    if (observeThisEntry) {
      try {
        observedArtifacts = fetchObservedArtifacts(entry);
        log(`observed ${observedArtifacts.length} candidate artifact(s) for ${entry.name}`);
      } catch (err) {
        observeError = err;
        log(`observing ${entry.name} failed — not classifying it this run: ${err?.message ?? err}`);
      }
    }
    return {
      entry,
      observedArtifacts,
      observeError,
      // Deliberately NOT `observeThisEntry`: a paused entry's own (possibly
      // zero) observation never counts as independent corroborating
      // evidence for `isObservationBlackout` (#14296 review). The scenario
      // this fix exists for is N routines all paused and all genuinely
      // dark — which would otherwise itself read as "N>=2 signature-bearing
      // entries all observed zero" and get swept into `unobserved` by the
      // blackout branch below, silently reproducing the exact outage this
      // fix exists to surface.
      hasSignature: Boolean(entry.signature) && !entry.paused,
      observedCount: observedArtifacts.length,
    };
  });

  // The lookup is blocked for the whole environment (GraphQL 403): none of the
  // routines can be verified, including ones whose own lookup happened to
  // return empty. Never `dark`, never a write (#8551).
  if (observations.some((o) => isGraphqlUnavailableError(o.observeError))) {
    log(
      "artifact lookup is unavailable in this environment (GitHub GraphQL is not available) — " +
        "every routine is unverifiable; filing and closing nothing this run (#8551)."
    );
    return observations.map(({ entry }) =>
      entry.paused
        ? { routine: entry.name, status: "paused" }
        : { routine: entry.name, status: "unverifiable", action: "lookup-unavailable" }
    );
  }

  if (isObservationBlackout(observations)) {
    log(
      `every signature-bearing routine observed 0 candidate artifacts — treating this as an ` +
        `artifact-query failure, not ${observations.filter((o) => o.hasSignature).length} dark routines. ` +
        `Filing nothing this run (#5606).`
    );
    return observations.map(({ entry, observeError }) =>
      observeError
        ? { routine: entry.name, status: "unobserved", action: "observe-failed" }
        : { routine: entry.name, status: "unobserved" }
    );
  }

  // Fail CLOSED on a failed search, run at most once for the whole batch. For
  // dark/unverifiable this avoids filing a duplicate issue on every run the
  // search is down (#5553); for alive it just means a recovered routine's
  // issue stays open one more run — cosmetic, not a correctness risk, so it
  // is not worth a second failure mode. Lazy: entries with no reason to look
  // (status "late") never pay for it.
  let candidates = null;
  let searchError = null;
  let searchAttempted = false;
  const getCandidates = () => {
    if (searchAttempted) return candidates;
    searchAttempted = true;
    try {
      candidates = searchCiFixIssues();
    } catch (err) {
      searchError = err;
      candidates = null;
    }
    return candidates;
  };

  return observations.map(({ entry, observedArtifacts, observeError }) => {
    if (observeError) {
      return { routine: entry.name, status: "unobserved", action: "observe-failed" };
    }
    const result = classifyRoutineLiveness({
      signature: entry.signature,
      periodDays: entry.periodDays,
      observedArtifacts,
      now,
      activatedAt: entry.activatedAt,
      paused: entry.paused,
    });
    matchedBy.set(entry.name, result.matched ?? null);

    if (result.status === "pending") {
      log(`${entry.name} is pending: ${result.reason}`);
    }
    // late and pending never file or close anything: late is below the issue
    // threshold, and pending (#activatedAt grace) has no artifact yet.
    // paused: existing findings are left alone (a human closes them).
    if (
      result.status === "late" ||
      result.status === "pending" ||
      result.status === "throttled" ||
      result.status === "paused"
    ) {
      return { routine: entry.name, status: result.status };
    }

    const cands = getCandidates();
    if (cands === null) {
      if (
        result.status === "dark" ||
        result.status === "blocked" ||
        result.status === "unverifiable"
      ) {
        log(
          `search for a prior routine-liveness issue failed — not filing for ${entry.name} ` +
            `this run, to avoid duplicating an issue the search could not see: ${searchError?.message}`
        );
        return { routine: entry.name, status: result.status, action: "search-failed" };
      }
      return { routine: entry.name, status: result.status };
    }

    const priorMatch = findPriorRoutineFindingCandidate(cands, entry.name);
    const existingIssue = priorMatch
      ? {
          number: priorMatch.number,
          state: getIssueState(priorMatch.number),
          filedStatus: extractRoutineFindingStatusFromTitle(priorMatch),
          closedAt: priorMatch.closedAt,
          stateReason: priorMatch.stateReason,
        }
      : null;

    if (existingIssue?.state === "error") {
      log(
        `could not read state of #${existingIssue.number} for ${entry.name} — leaving it alone this run (#6374)`
      );
      return { routine: entry.name, status: result.status, action: "state-error" };
    }

    const decision = decideIssueTransition({ status: result.status, existingIssue, now });

    if (decision.action === "no-op") {
      return { routine: entry.name, status: result.status };
    }

    if (decision.action === "cooldown") {
      log(
        `Issue #${decision.issueNumber} for ${entry.name} closed within ${FINDING_COOLDOWN_DAYS} days — not re-filing (#9072).`
      );
      return {
        routine: entry.name,
        status: result.status,
        action: "cooldown",
        issueNumber: decision.issueNumber,
      };
    }

    if (decision.action === "skip") {
      log(
        `Issue #${decision.issueNumber} already tracks ${entry.name}'s ${result.status} liveness — skipping.`
      );
      return {
        routine: entry.name,
        status: result.status,
        action: "skip",
        issueNumber: decision.issueNumber,
      };
    }

    if (decision.action === "close") {
      const comment = buildRoutineRecoveryComment({
        name: entry.name,
        runId,
        matched: result.matched,
      });
      if (dryRun) {
        log(`[dry-run] would close #${decision.issueNumber} — ${entry.name} recovered to alive.`);
        return {
          routine: entry.name,
          status: result.status,
          action: "would-close",
          issueNumber: decision.issueNumber,
        };
      }
      closeIssue(decision.issueNumber, comment);
      log(`Closed issue #${decision.issueNumber} — ${entry.name} recovered to alive.`);
      return {
        routine: entry.name,
        status: result.status,
        action: "close",
        issueNumber: decision.issueNumber,
      };
    }

    // decision.action === "create"
    const title = buildRoutineFindingTitle(entry.name, result.status);
    const body = buildRoutineFindingBody({
      name: entry.name,
      triggerId: entry.triggerId,
      status: result.status,
      periodDays: entry.periodDays,
      reason: entry.unverifiableReason ?? result.reason,
      matched: result.matched,
    });
    const labels = [
      FINDING_LABEL,
      result.status === "blocked" ? "ready-for-human" : COORDINATION_LABELS.READY,
    ];
    if (dryRun) {
      log(`[dry-run] would create "${title}"`);
      return { routine: entry.name, status: result.status, action: "would-create" };
    }
    const issueNumber = createIssue(title, body, labels, result.status);
    log(`Created issue #${issueNumber} for ${entry.name}'s ${result.status} liveness.`);

    return { routine: entry.name, status: result.status, action: "create", issueNumber };
  });
}

/** The one `observe` mode a `pr-title` signature may opt into. */
export const LATEST_MATCHING_COMMIT = "latest-matching-commit";

/**
 * Pure: the `observedAt` of a PR under `observe: "latest-matching-commit"` —
 * the newest `committedDate` among its commits whose `messageHeadline` matches
 * the signature pattern, else `createdAt`. A long-lived PR that a routine
 * commits to on every fire (mbe-ui-quality's ledger PR) is dated by its latest
 * fire, not its first day; `mergedAt` is never used — a merge is someone
 * else's act, not a fire. An unparseable commit date is ignored, never read
 * as fresh.
 *
 * @param {{createdAt?: string, commits?: Array<{messageHeadline?: string, committedDate?: string}>}} pr
 * @param {{pattern: string}} signature
 * @returns {string|undefined}
 */
export function latestMatchingCommitAt(pr, signature) {
  const pattern = new RegExp(signature.pattern);
  const newest = (pr.commits ?? [])
    .filter((c) => pattern.test(c?.messageHeadline ?? ""))
    .map((c) => ({ at: c.committedDate, ms: new Date(c.committedDate ?? "").getTime() }))
    .filter((c) => Number.isFinite(c.ms))
    .sort((a, b) => b.ms - a.ms)[0];
  return newest ? newest.at : pr.createdAt;
}

/** Page size for the REST commit listings below (GitHub's maximum). */
const COMMITS_PER_PAGE = 100;
/**
 * Pages read from an open PR's head branch before giving up. The branch
 * carries `main`'s merged-in history, newest first, so a live routine's
 * ledger commit is on page 1; ten pages is weeks of `main` traffic, past
 * which the routine is `dark` whatever the exact date.
 */
export const MAX_BRANCH_COMMIT_PAGES = 10;

/** Real `apiGet`: one `gh api` GET, parsed. `{owner}/{repo}` resolve from the checkout. */
function ghApiGet(path) {
  return JSON.parse(
    execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  );
}

/** Pure: a REST commit row as the `{messageHeadline, committedDate}` `latestMatchingCommitAt` reads. */
function toHeadlineCommit(row) {
  return {
    messageHeadline: String(row?.commit?.message ?? "").split("\n")[0],
    committedDate: row?.commit?.committer?.date,
  };
}

/**
 * The commits that date one title-matching PR under `observe:
 * "latest-matching-commit"`, via REST — never the GraphQL `commits` field,
 * whose `first: 100` both breaks the 500,000-node limit inside a `--limit
 * 50` list (review N1) and hides every commit past the 100th (N2).
 *
 * - Open PR: its head branch, newest first, stopping at the first page that
 *   carries a match.
 * - Closed or merged PR: its own commit list, every page (GitHub caps it at
 *   250) — its branch may already be deleted.
 *
 * @param {(path: string) => Array<object>} apiGet
 * @param {{number?: number, state?: string, headRefName?: string}} pr
 * @param {RegExp} pattern
 */
function fetchPrCommits(apiGet, pr, pattern) {
  const open = pr.state === "OPEN" && pr.headRefName;
  const base = open
    ? `repos/{owner}/{repo}/commits?sha=${pr.headRefName}&per_page=${COMMITS_PER_PAGE}`
    : `repos/{owner}/{repo}/pulls/${pr.number}/commits?per_page=${COMMITS_PER_PAGE}`;
  const commits = [];
  for (let page = 1; !open || page <= MAX_BRANCH_COMMIT_PAGES; page++) {
    const rows = apiGet(`${base}&page=${page}`);
    const mapped = (Array.isArray(rows) ? rows : []).map(toHeadlineCommit);
    commits.push(...mapped);
    if (mapped.length < COMMITS_PER_PAGE) break;
    if (open && mapped.some((c) => pattern.test(c.messageHeadline))) break;
  }
  return commits;
}

/** One comment fetch per client per run, shared by every heartbeat routine. */
const heartbeatCommentCache = new WeakMap();

/**
 * All comments on one heartbeat issue. Goes through `ghClient.issue.view`,
 * whose REST fallback works where `gh` GraphQL does not (Claude Code Remote).
 */
function fetchHeartbeatComments(ghClient, issueNumber) {
  let perIssue = heartbeatCommentCache.get(ghClient);
  if (!perIssue) {
    perIssue = new Map();
    heartbeatCommentCache.set(ghClient, perIssue);
  }
  if (!perIssue.has(issueNumber)) {
    const view = ghClient.issue.view(issueNumber, ["--json", "comments"]);
    perIssue.set(issueNumber, Array.isArray(view?.comments) ? view.comments : []);
  }
  return perIssue.get(issueNumber);
}

/**
 * Observed heartbeat artifacts for one routine: the valid
 * `heartbeat: <routine> ...` lines on the current and the previous heartbeat
 * log, or on the routine's own issue. REST comments carry `created_at`, `gh`
 * ones `createdAt`; both are read.
 */
function fetchHeartbeatArtifacts(ghClient, routineName, issueNumber) {
  const logs = issueNumber
    ? [issueNumber]
    : [HEARTBEAT_ISSUE_NUMBER, PREVIOUS_HEARTBEAT_ISSUE_NUMBER];
  const comments = logs.flatMap((number) => fetchHeartbeatComments(ghClient, number));
  return comments.flatMap((comment) => {
    // The heartbeat is the comment's FIRST line: routines post from a Claude
    // Code session, which appends a "---\n_Generated by Claude Code_" footer,
    // so parsing the whole body read every real heartbeat as absent (#6524).
    const firstLine = String(comment?.body ?? "")
      .trimStart()
      .split(/\r?\n/, 1)[0];
    const beat = parseHeartbeatLine(firstLine);
    if (!beat || beat.routine !== routineName) return [];
    return [
      {
        type: "heartbeat",
        state: beat.state,
        note: beat.note,
        observedAt: comment.createdAt ?? comment.created_at,
      },
    ];
  });
}

/** GitHub refuses new comments on an issue that has this many. */
const ISSUE_COMMENT_LIMIT = 2500;

/** Comments at which the log is reported: about two weeks early at 66 a day (2026-12-28). */
export const HEARTBEAT_LOG_WARN_AT = 1500;

export function buildHeartbeatLogTitle(issueNumber) {
  return `ci-fix: routine heartbeat log #${issueNumber} is nearly full`;
}

/**
 * Files one issue for the Owner when the current heartbeat log nears GitHub's
 * comment limit. The last log filled up unseen, and every routine's heartbeat
 * was then refused (#14790). Moving to a new log edits `docs/routines/**`,
 * which no routine may do itself.
 *
 * @param {{
 *   ghClient: object,
 *   searchIssues: () => Array<{number: number, title: string}>,
 *   getIssueState: (issueNumber: number) => "open"|"closed"|"missing"|"error",
 *   createIssue: (title: string, body: string, labels: string[], status: string) => number,
 *   log?: (msg: string) => void,
 *   dryRun?: boolean,
 * }} deps
 */
export function warnHeartbeatLogNearLimit({
  ghClient,
  searchIssues,
  getIssueState,
  createIssue,
  log = () => {},
  dryRun = false,
}) {
  const count = fetchHeartbeatComments(ghClient, HEARTBEAT_ISSUE_NUMBER).length;
  log(`heartbeat log #${HEARTBEAT_ISSUE_NUMBER}: ${count} of ${ISSUE_COMMENT_LIMIT} comments`);
  if (count < HEARTBEAT_LOG_WARN_AT) return;

  const title = buildHeartbeatLogTitle(HEARTBEAT_ISSUE_NUMBER);
  // Fails closed, as fileFleetLateFinding does: a failed state lookup counts as open.
  const open = searchIssues().find(
    (c) => c.title === title && !["closed", "missing"].includes(getIssueState(c.number))
  );
  if (open) {
    log(`Issue #${open.number} already reports the full heartbeat log — skipping.`);
    return;
  }
  if (dryRun) {
    log(`[dry-run] would create "${title}"`);
    return;
  }
  const body =
    `The heartbeat log #${HEARTBEAT_ISSUE_NUMBER} has ${count} comments. GitHub refuses new ones at ` +
    `${ISSUE_COMMENT_LIMIT}, and then no routine can report that it ran.\n\n` +
    `To move to a new log:\n\n` +
    `1. Create an issue like #${HEARTBEAT_ISSUE_NUMBER} and close it.\n` +
    `2. In \`scripts/routine-manifest.mjs\`, set \`PREVIOUS_HEARTBEAT_ISSUE_NUMBER\` to ` +
    `${HEARTBEAT_ISSUE_NUMBER} and \`HEARTBEAT_ISSUE_NUMBER\` to the new number.\n` +
    `3. Replace the number in \`docs/routines/*.md\` and \`docs/scheduled-tasks.md\`. ` +
    `\`routine-heartbeat-rest.test.mjs\` fails until every routine is changed.\n` +
    `4. Put \`Closes\` and this issue's number in that pull request.\n` +
    `5. After the merge, change the number in each live trigger that holds a full prompt.\n\n` +
    `Closing this issue without moving the log files it again the next day.`;
  createIssue(title, body, [], "blocked");
  log(`Created "${title}".`);
}

/**
 * Fetches observed artifacts for one manifest entry via a real `@mbe/gh-client`
 * instance. Search results are capped at 50 and not date-sorted server-side
 * (the REST search fallback doesn't set `sort=created`) — acceptable here
 * because `classifyRoutineLiveness()` only needs the single most-recent
 * match, not a complete history.
 *
 * `observe: "latest-matching-commit"` fetches commits (via `apiGet`, `gh
 * api` by default) only for the PRs whose title matches the signature — the
 * only ones `classifyRoutineLiveness()` reads.
 *
 * @param {ReturnType<typeof createGhClient>} ghClient
 * @param {import("./routine-manifest.mjs").RoutineManifestEntry} entry
 * @param {{apiGet?: (path: string) => Array<object>}} [deps]
 * @returns {Array<{type: string, title?: string, labels?: string[], observedAt?: string}>}
 */
export function fetchObservedArtifactsViaGhClient(ghClient, entry, { apiGet = ghApiGet } = {}) {
  const signature = entry.signature;
  if (!signature) return [];

  if (signature.type === "heartbeat") {
    return fetchHeartbeatArtifacts(ghClient, entry.name, signature.issueNumber);
  }

  if (signature.type === "pr-title") {
    const latestCommit = signature.observe === LATEST_MATCHING_COMMIT;
    const pattern = new RegExp(signature.pattern);
    const prs =
      /** @type {Array<{title: string, number?: number, state?: string, headRefName?: string, createdAt?: string, mergedAt?: string|null}>} */ (
        ghClient.pr.list([
          "--search",
          signature.searchTerm,
          "--state",
          "all",
          "--json",
          latestCommit ? "title,createdAt,mergedAt,number,state,headRefName" : "title,createdAt",
          "--limit",
          "50",
        ])
      );
    return prs.map((pr) => ({
      type: "pr",
      title: pr.title,
      observedAt: !latestCommit
        ? pr.createdAt
        : pattern.test(pr.title ?? "")
          ? latestMatchingCommitAt(
              { ...pr, commits: fetchPrCommits(apiGet, pr, pattern) },
              signature
            )
          : pr.createdAt,
    }));
  }

  if (signature.type === "issue-label") {
    const issues =
      /** @type {Array<{title: string, labels?: Array<{name: string}|string>, createdAt?: string}>} */ (
        ghClient.issue.list([
          "--label",
          signature.label,
          "--state",
          "all",
          "--json",
          "title,labels,createdAt",
          "--limit",
          "50",
        ])
      );
    return issues.map((issue) => ({
      type: "issue",
      labels: (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label.name)),
      observedAt: issue.createdAt,
    }));
  }

  return [];
}

/**
 * Pure: parses CLI arguments. `--dry-run` is the only flag; anything else is
 * rejected rather than silently ignored, so a typo can never turn a read-only
 * intent into a writing run.
 *
 * @param {string[]} argv
 * @returns {{dryRun: boolean}}
 */
export function parseCliArgs(argv) {
  let dryRun = false;
  for (const arg of argv) {
    if (arg === "--dry-run") dryRun = true;
    else throw new Error(`routine-liveness: unknown argument "${arg}" (supported: --dry-run)`);
  }
  return { dryRun };
}

/**
 * Pure: a plain-text table of `routine | status | action` for the results.
 *
 * @param {Array<{routine: string, status: string, action?: string}>} results
 * @returns {string}
 */
export function formatClassificationTable(results) {
  const rows = [
    ["ROUTINE", "STATUS", "ACTION"],
    ...results.map((r) => [r.routine, r.status, r.action ?? "-"]),
  ];
  const widths = [0, 1, 2].map((i) => Math.max(...rows.map((row) => row[i].length)));
  return rows
    .map((row) =>
      row
        .map((cell, i) => cell.padEnd(widths[i]))
        .join("  ")
        .trimEnd()
    )
    .join("\n");
}

function main() {
  const { dryRun } = parseCliArgs(process.argv.slice(2));
  const ghClient = createGhClient({ timeoutMs: GH_CLIENT_TIMEOUT_MS });

  console.error(
    `Checking liveness of ${ROUTINE_MANIFEST.filter((e) => !e.outOfScope).length} routine(s).`
  );

  // Scoped to this producer's own title namespace, and limited explicitly.
  // `gh issue list` defaults to 30 rows — against a repo creating ~2.7 ci-fix
  // issues a day, that page covers about eleven days, so a bare `--label
  // ci-fix` search loses sight of its own prior issues and re-files them
  // roughly every eleven days, forever. Searching the title prefix bounds the
  // page by producer rather than by recency.
  const searchIssues = () =>
    ghClient.issue.list([
      "--search",
      '"ci-fix: routine" in:title',
      "--state",
      "all",
      "--limit",
      "200",
      "--json",
      "number,title,closedAt,stateReason",
    ]);
  const shared = {
    getIssueState: (issueNumber) => issueState(ghClient, issueNumber),
    createIssue: (title, body, _labels, status) =>
      parseIssueNumberFromUrl(
        ghClient.issue.create(buildRoutineFindingCreateArgs(title, body, status))
      ),
    log: (msg) => console.error(msg),
    dryRun,
  };

  const results = runRoutineLivenessCheck({
    ...shared,
    manifest: ROUTINE_MANIFEST,
    fetchObservedArtifacts: (entry) => fetchObservedArtifactsViaGhClient(ghClient, entry),
    now: new Date().toISOString(),
    searchCiFixIssues: searchIssues,
    closeIssue: (issueNumber, comment) =>
      ghClient.issue.close(issueNumber, ["--reason", "completed", "--comment", comment]),
    runId: process.env.GITHUB_RUN_ID,
    // A dry run writes nothing, metrics included.
    recordMetric: dryRun ? () => {} : (row) => append("routine-liveness", row),
  });

  try {
    warnHeartbeatLogNearLimit({ ...shared, ghClient, searchIssues });
  } catch (err) {
    console.error(`could not check the heartbeat log's size: ${err?.message ?? err}`);
    process.exitCode = 1;
  }

  if (dryRun) {
    console.error(`${formatClassificationTable(results)}\n(dry-run: nothing was written)`);
  }

  const findings = results.filter(
    (r) => r.status === "dark" || r.status === "blocked" || r.status === "unverifiable"
  );
  if (findings.length > 0) {
    console.error(`${findings.length} routine(s) flagged (dark or unverifiable).`);
  }

  // A routine whose observation failed was not classified: finish the run for
  // every other routine, then fail the job so the gap is visible (review N1).
  const unobserved = results.filter((r) => r.action === "observe-failed");
  if (unobserved.length > 0) {
    console.error(`${unobserved.length} routine(s) could not be observed this run.`);
    process.exitCode = 1;
  }

  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
