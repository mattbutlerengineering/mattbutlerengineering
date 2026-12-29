#!/usr/bin/env node
/**
 * routine-manifest.mjs — machine-readable catalog of claude.ai RemoteTrigger
 * routines, paired with a detectable artifact signature (#5552).
 *
 * `scripts/scheduled-workflow-health.mjs` watches GitHub Actions scheduled
 * workflows for failing streaks. RemoteTriggers have no Actions presence at
 * all — that detector structurally cannot see them — so nothing watched the
 * `mbe-*` routine chain until a human read the weekly retro. It died silently
 * for 19 days once (2026-07-10 account migration) and went dark again for at
 * least a week (`mbe-weekly-improve`, Friday 2026-09-18) before a title
 * convention (#5344/#5373) made the second instance detectable at all.
 *
 * Each entry below either declares a `signature` (how to recognize this
 * routine's expected artifact) or an explicit reason it can't be verified
 * yet. `docs/scheduled-tasks.md`'s routine catalog table is the prose source
 * of truth for routines that already have a row — `parseRoutineCatalog()`
 * reads it so a coverage test (`scripts/__tests__/routine-liveness.test.mjs`)
 * can fail when a catalog row has no manifest entry. The check is one way:
 * a name that arrives only from `scripts/routines/<name>.json` is not
 * required to appear in that table.
 *
 * A new routine is that json fragment (filename stem equals `name`) plus
 * `docs/routines/<name>.md`. It is not a new catalog row and not an edit of
 * `BUILTIN_ROUTINES`. `loadRoutineFragments()` appends the fragments.
 *
 * Two distinct reasons a manifest entry can lack a `signature`:
 *   - `outOfScope: true`   — not a RemoteTrigger at all (runs in GitHub
 *     Actions instead) and already watched by scheduled-workflow-health.mjs.
 *     Never classified, never filed as a finding by this checker.
 *   - `unverifiable: true` — IS a RemoteTrigger routine, but its prompt
 *     documents no distinguishing PR/issue signature yet — the exact gap
 *     #5344/#5373 closed for `mbe-weekly-improve`. Classified as
 *     `unverifiable` and filed as a finding, per the issue's "fail closed on
 *     no signature defined" rule — silently passing it is how
 *     `mbe-weekly-improve` went two retros unverified.
 *   - `paused: {since, reason}` — IS a RemoteTrigger routine, but disabled on
 *     purpose. Classified `paused`; never observed, filed, or auto-closed
 *     (#6440, #6443) as long as the entry declares no `signature` (it may
 *     coexist with `unverifiable` so the signature note survives until the
 *     routine is re-enabled and `paused` is removed). With a `signature`,
 *     the pause expires (#14296, `routine-liveness.mjs`'s
 *     `classifyRoutineLiveness`): `since` under 3 days old still reads
 *     `paused`; 3+ days old with a fresh matching artifact reads `alive`
 *     (the entry is stale — the routine resumed); 7+ days old with no
 *     matching artifact since `since` reads `dark` and is observed and
 *     filed like any other dark routine, so a pause can no longer hide an
 *     outage indefinitely the way it did 2026-12-20..25.
 *
 * #7043 gave mbe-daily-issue a heartbeat final step so a healthy no-op fire
 * does not read as `dark`. mbe-night and mbe-midday, the other two routines
 * that question covered, were retired on 2026-11-15 (paused since 2026-09-25,
 * superseded by mbe-feature-drain) and removed from this manifest. mbe-prune
 * was retired on 2026-11-18 (#9070) and removed the same way.
 *
 * @module routine-manifest
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROUTINES_DIR = join(dirname(fileURLToPath(import.meta.url)), "routines");

/**
 * @typedef {{type: "pr-title", pattern: string, searchTerm: string, observe?: "latest-matching-commit"}} PrTitleSignature
 * `observe: "latest-matching-commit"` (opt-in) dates a matching PR by its newest
 * commit whose headline matches `pattern` instead of `mergedAt ?? createdAt` —
 * for a routine that commits to one long-lived PR on every fire.
 */
/** @typedef {{type: "issue-label", label: string}} IssueLabelSignature */
/**
 * @typedef {{type: "heartbeat", issueNumber?: number}} HeartbeatSignature
 * The routine posts `heartbeat: <name> <YYYY-MM-DD> <ok|noop|throttled|error> [note]`
 * as a comment on the closed issue `HEARTBEAT_ISSUE_NUMBER` on every fire (#6190).
 * `issueNumber` (opt-in) reads that comment from a routine's own tracking issue
 * instead (mbe-test-prune, #10745).
 */
/** @typedef {PrTitleSignature | IssueLabelSignature | HeartbeatSignature} RoutineSignature */

/**
 * The intentionally CLOSED issue every heartbeat-signature routine comments on
 * once per fire. Configured here, in one place (Matt, 2026-10-10; #5978).
 */
export const HEARTBEAT_ISSUE_NUMBER = 14812;

/**
 * The log before that one. Still read, because a weekly routine's last heartbeat
 * stays there for days after a move (#14790). To move to a new log: copy the
 * current number here, set the new one above, and change the number in every
 * `docs/routines/*.md` (pinned by routine-heartbeat-rest.test.mjs) and in any
 * live trigger that holds a full prompt.
 */
export const PREVIOUS_HEARTBEAT_ISSUE_NUMBER = 6211;

/**
 * @typedef {Object} RoutineManifestEntry
 * @property {string} name                repo-unique routine name, matches docs/scheduled-tasks.md's catalog
 * @property {string|null} triggerId      RemoteTrigger id, or null when out of scope
 * @property {number} periodDays          expected cadence in days (1 = daily, 7 = weekly)
 * @property {RoutineSignature} [signature]
 * @property {boolean} [outOfScope]
 * @property {string} [outOfScopeReason]
 * @property {boolean} [unverifiable]
 * @property {string} [unverifiableReason]
 * @property {{since: string, reason: string}} [paused]  intentionally paused (RemoteTrigger
 *                                        disabled on purpose): classified `paused`, never filed
 *                                        or auto-closed. Remove this field to re-enable checking.
 * @property {string} [activatedAt]       ISO date the RemoteTrigger was created; until it is
 *                                        2 x periodDays old, a routine with no matching artifact
 *                                        is `pending`, not `dark` (routine-liveness.mjs)
 */

/** @type {RoutineManifestEntry[]} */
const BUILTIN_ROUTINES = [
  {
    name: "mbe-deep-audit",
    triggerId: null,
    periodDays: 7,
    outOfScope: true,
    outOfScopeReason:
      "Disabled RemoteTrigger — runs in GitHub Actions (audit-sweep.yml) instead, already watched by scripts/scheduled-workflow-health.mjs.",
  },
  {
    name: "drift-fix",
    triggerId: null,
    periodDays: 1,
    outOfScope: true,
    outOfScopeReason:
      "Not a RemoteTrigger — runs in GitHub Actions (drift-fix.yml), already watched by scripts/scheduled-workflow-health.mjs.",
  },
  {
    name: "metrics-collectors",
    triggerId: null,
    periodDays: 1,
    outOfScope: true,
    outOfScopeReason:
      "Not a RemoteTrigger — runs in GitHub Actions (metrics-collectors.yml) because the review-burden collector needs the gh CLI, not available in a CCR session; already watched by scripts/scheduled-workflow-health.mjs.",
  },
  {
    name: "mbe-evening",
    triggerId: "trig_01PHwfbFQcFveYajVPaTrbZk",
    periodDays: 1,
    // #12865: switched from a conditional `pr-title` signature
    // (`optimize-implement-queue`, which only opens a PR when a main-located
    // file changes — reading dark for 70.2h on clean/metrics-only fires) to an
    // unconditional heartbeat, matching mbe-auditor/mbe-daily-issue/
    // mbe-morning/mbe-doc-rot.
    // activatedAt: grace until the live prompt gains the heartbeat step.
    activatedAt: "2026-12-19",
    signature: { type: "heartbeat" },
  },
  {
    name: "mbe-auditor",
    triggerId: "trig_019cUkf16QbqTL7RrVXXqXsw",
    periodDays: 1,
    // #6190: fired and succeeded daily 10-01..10-10 while this checker read it
    // dark — on a clean day it files nothing by design (zero issues is
    // success), so an artifact signature cannot see it. It posts a heartbeat.
    // activatedAt: grace until the live prompt gains the heartbeat step.
    activatedAt: "2026-10-10",
    signature: { type: "heartbeat" },
  },
  {
    name: "mbe-daily-issue",
    triggerId: "trig_01Df3XFeJnGYeH33NeqE1Mp3",
    periodDays: 1,
    // #7043: the pr-title signature confirmed live 2026-09-25 by #5763 ("…
    // (mbe-daily-issue #5759)") could not see a healthy no-op day — step 1
    // explicitly allows "open nothing, comment nothing, end the run" when the
    // `ready` queue is empty, so a run with nothing to do produced no PR and
    // read identically to the routine not having run at all. Switched to the
    // same heartbeat convention already proven for mbe-auditor/mbe-morning
    // (#6190/#6157); the merged-PR title suffix (step 5) is untouched and
    // still required, it just isn't the liveness signal anymore.
    // activatedAt: grace until the live RemoteTrigger prompt gains the
    // heartbeat step (docs/scheduled-tasks.md's edit-then-apply process).
    activatedAt: "2026-10-19",
    signature: { type: "heartbeat" },
  },
  {
    name: "mbe-morning",
    triggerId: "trig_01QYoHCMjUgJybAoXUvjjrWX",
    periodDays: 1,
    // #6157: the ACMM-audit pr-title signature was retired in #5955 (it is
    // acmm-regression.yml's artifact), leaving only /ideate, which produces
    // no artifact on most days. It posts a heartbeat each fire instead.
    // activatedAt: grace until the live prompt gains the heartbeat step.
    activatedAt: "2026-10-10",
    signature: { type: "heartbeat" },
  },
  {
    name: "mbe-learning-loop",
    triggerId: "trig_018hcYeu5uCXgiddRwqaeYwd",
    periodDays: 1,
    signature: {
      type: "pr-title",
      pattern: String.raw`chore\(metrics\): learning-loop \d{4}-\d{2}-\d{2}`,
      searchTerm: "learning-loop",
    },
  },
  {
    name: "mbe-weekly-improve",
    triggerId: "trig_01G12wULcCweXSb2jmVkChPW",
    periodDays: 7,
    signature: {
      type: "pr-title",
      pattern: String.raw`weekly improve \d{4}-\d{2}-\d{2}`,
      searchTerm: "weekly improve",
    },
  },
  {
    name: "mbe-doc-rot",
    triggerId: "trig_0176gF6ty4Jg8oyyXYApKWyi",
    periodDays: 7,
    // #12598: a clean week opens no PR, so a pr-title signature read it dark.
    // activatedAt: grace until the live prompt gains the heartbeat step.
    activatedAt: "2026-12-16",
    signature: { type: "heartbeat" },
  },
  {
    name: "mbe-weekly-retro",
    triggerId: "trig_01VczFFpZUHi1vTdrfTauMkh",
    periodDays: 7,
    signature: {
      type: "pr-title",
      pattern: String.raw`docs: weekly process retro \d{4}-\d{2}-\d{2}`,
      searchTerm: "weekly process retro",
    },
  },
  {
    name: "mbe-monthly-meta-audit",
    triggerId: "trig_01SoWm7jxBGnJHxiyTMEKX1i",
    periodDays: 31,
    // Confirmed live 2026-10-01 by PR #5950, titled "chore(meta): monthly
    // meta-audit 2026-10-01 — guard unreachable mbe CLI commands" (#5748).
    // The PR is the signature target rather than the `ready` issues this
    // routine also files: those are conditional ("for the rest") and carry
    // no distinct label.
    signature: {
      type: "pr-title",
      pattern: String.raw`chore\(meta\): monthly meta-audit \d{4}-\d{2}-\d{2}`,
      searchTerm: "monthly meta-audit",
    },
  },
  {
    name: "mbe-ui-quality",
    // RemoteTrigger created 2026-09-30 by the ui-quality-loop Ship stage;
    // routine-liveness.mjs's `activatedAt` grace keeps the first two days
    // `pending` instead of `dark`.
    triggerId: "trig_01DYzgRBp66dxwQ828y9x1jV",
    // #6190: heartbeat, not the ledger PR — a rate-limited fire (10-09, 10-10)
    // never reaches its ledger commit, so that artifact cannot tell throttled
    // from dark. activatedAt was 2026-09-30 (trigger creation); reset to the
    // heartbeat switch for the same grace as the other two.
    activatedAt: "2026-10-10",
    periodDays: 1,
    signature: { type: "heartbeat" },
  },
  {
    name: "mbe-feature-drain",
    // Two live RemoteTriggers: trig_01RT7JnCPWyxw4fcKKVmCTb8 (`3 * * * *`,
    // mbe-feature-drain-a) and trig_013Yd7dJ2X98nAwME7fi7iqx (`33 * * * *`,
    // mbe-feature-drain-b, kept by Owner decision, #14007). `triggerId` names -a.
    // One manifest entry, one liveness question: did the drain fire today?
    // The prompt posts `noop` at most once per UTC day to keep the log readable;
    // `ok`/`error`/`throttled` post on every fire.
    triggerId: "trig_01RT7JnCPWyxw4fcKKVmCTb8",
    periodDays: 1,
    activatedAt: "2026-10-16",
    signature: { type: "heartbeat" },
  },
];

/** Names frozen in the builtin array. A new routine does not extend this list. */
export const BUILTIN_ROUTINE_NAMES = BUILTIN_ROUTINES.map((entry) => entry.name);

/**
 * Load `scripts/routines/*.json` fragments.
 *
 * A missing directory is an empty list. The filename stem must equal
 * `entry.name`. A name that duplicates a builtin or another fragment throws.
 *
 * @param {string} dir
 * @param {string[]} [reservedNames]
 * @returns {RoutineManifestEntry[]}
 */
export function loadRoutineFragments(dir, reservedNames = BUILTIN_ROUTINE_NAMES) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (err) {
    if (err && err.code === "ENOENT") return [];
    throw err;
  }

  const reserved = new Set(reservedNames);
  const fragments = [];
  for (const filename of names.filter((name) => name.endsWith(".json")).sort()) {
    const stem = filename.slice(0, -".json".length);
    const entry = JSON.parse(readFileSync(join(dir, filename), "utf8"));
    if (!entry || typeof entry !== "object" || entry.name !== stem) {
      throw new Error(
        `${filename}: filename must match the name field (got ${JSON.stringify(entry?.name)})`
      );
    }
    if (reserved.has(entry.name)) {
      throw new Error(`${filename}: duplicate routine name ${entry.name}`);
    }
    reserved.add(entry.name);
    fragments.push(entry);
  }
  return fragments;
}

/** Builtin entries plus every fragment under `scripts/routines/`. */
export const ROUTINE_MANIFEST = [
  ...BUILTIN_ROUTINES,
  ...loadRoutineFragments(DEFAULT_ROUTINES_DIR),
];

const CATALOG_ROW_PATTERN = /^\|\s*`([a-z0-9-]+)`/;
const TRIGGER_CELL_PATTERN = /`([a-zA-Z0-9_]+)`/;

/**
 * Pure: extracts `{name, triggerId}` for every row of `docs/scheduled-tasks.md`'s
 * "## Routine catalog" markdown table. `triggerId` is `null` for rows whose
 * Trigger ID cell has no backtick-quoted value (disabled / runs in GitHub
 * Actions, e.g. `— (disabled; runs in GH Actions)`).
 *
 * @param {string} markdown full contents of docs/scheduled-tasks.md
 * @returns {Array<{name: string, triggerId: string|null}>}
 */
export function parseRoutineCatalog(markdown) {
  const lines = markdown.split("\n");
  const headerIndex = lines.findIndex((line) => /^\|\s*Routine\s*\|/.test(line));
  if (headerIndex === -1) return [];

  const rows = [];
  // headerIndex + 1 is the `| --- | --- |` separator row; data starts after it.
  for (let i = headerIndex + 2; i < lines.length; i++) {
    const line = lines[i];
    const match = CATALOG_ROW_PATTERN.exec(line);
    if (!match) break; // table ended (first line back at column 0 without a name cell)

    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    const triggerMatch = TRIGGER_CELL_PATTERN.exec(cells[1] ?? "");
    rows.push({ name: match[1], triggerId: triggerMatch ? triggerMatch[1] : null });
  }

  return rows;
}
