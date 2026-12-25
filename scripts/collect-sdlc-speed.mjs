#!/usr/bin/env node

/**
 * Weekly SDLC-speed sensor (#6654, tracking #6637).
 *
 * Replaces ad-hoc hand measurement in mbe-weekly-retro with a recorded series:
 * PR open->merge by author class, ci.yml wall time on pull_request runs, and
 * whether main's branch protection is `strict`.
 *
 * Pitfalls taken from .claude/rules/gotchas.md § CI (the ciHealth bullet):
 *  - CI runs are scoped to `event=pull_request` on ci.yml only, and
 *    cancelled/skipped/in-flight runs are dropped, not folded into a denominator.
 *  - The week-over-week baseline is the latest recorded row (our own timestamp,
 *    never a platform `updatedAt`) at least `--days` earlier, so compared windows
 *    never overlap (#8418); see selectBaseline.
 *
 * Usage:
 *   node scripts/collect-sdlc-speed.mjs [--days 7] [--record] [--regressions] [--check-due]
 *     --record       upsert today's `sdlcSpeed` row into metrics/process-metrics.jsonl
 *     --regressions  add `proposals`: de-duplicated regression issues (at most one)
 *     --check-due    print "true"/"false": is today's run due, with no API calls
 *                    (#9236: Monday, or self-heal once the latest merged row is
 *                    a full `--days` window old — see isSdlcSpeedDue)
 * Output is one JSON document on stdout, except under --check-due.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isAgentPr, isBookkeepingPr } from "../plugins/acmm/scripts/agent-pr.js";
import { resolvePath } from "./metrics-store.mjs";

export const SENSOR = "sdlcSpeed";
export const AUTHOR_CLASSES = ["human", "agent", "dependabot", "github-actions"];
export const CLASS_P90_REGRESSION = 1.5;

/**
 * Fewest merged PRs a class needs before its p90 can carry a regression
 * proposal. Below 10 samples the 90th percentile IS the slowest PR, so one
 * unusually large change reads as a week-over-week collapse in flow. Measured
 * 2026-11-30: the dependabot class held 4 merged PRs and a single grouped bump
 * of 42 production dependencies (#9455, 175 min) moved its p90 46.2 -> 174.3
 * min (+277%), which the retro would have filed as a `ready` issue.
 */
export const MIN_CLASS_P90_SAMPLE = 10;
export const CI_P50_REGRESSION = 1.3;
/**
 * ADR-036: PR CI must reach `CI Gate` in at most this many minutes at p90, measured
 * from the ci.yml run's `created_at` (queue included) to the `CI Gate` job's
 * `completed_at`, over the rolling window's pull_request runs.
 */
export const CI_PUSH_TO_GATE_P90_MAX_MIN = 15;
const GATE_JOB_NAME = "CI Gate";
/**
 * Per-run `jobs` calls are one request each, capped at this many. A busy week
 * holds ~1000 PR runs, so the sample is spread evenly over the whole window
 * (`selectGateSample`), never the newest N. 150 keeps the p90 meaningful and
 * far under the 1000 req/h GITHUB_TOKEN budget alongside the other sensors.
 */
const MAX_JOB_SAMPLES = 150;
/** Lockfile attribution needs 1-2 calls per run; sample the newest runs only. */
const MAX_LOCKFILE_SAMPLES = 60;
const LOCKFILE = "pnpm-lock.yaml";
const MS_PER_MIN = 60_000;

/** @param {{ author?: string, labels?: string[], headRefName?: string }} pr */
export function classifyAuthor(pr) {
  const login = (pr.author ?? "")
    .toLowerCase()
    .replace(/^app\//, "")
    .replace(/\[bot\]$/, "");
  if (login === "dependabot") return "dependabot";
  if (login === "github-actions") return "github-actions";
  return isAgentPr({ author: pr.author, labels: pr.labels ?? [], headRefName: pr.headRefName })
    ? "agent"
    : "human";
}

/** Nearest-rank percentile; 0 for an empty list (never NaN). */
export function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

const minutesBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / MS_PER_MIN;
const round1 = (n) => Math.round(n * 10) / 10;

/**
 * @param {object} item one entry of `gh api repos/{owner}/{repo}/pulls`. Unlike
 *   `search/issues` it carries `head.ref`, which the canonical agent predicate needs.
 */
export function normalizePull(item) {
  const mergedAt = item?.merged_at;
  if (!mergedAt || !item.created_at) return null;
  const labels = (item.labels ?? []).map((l) => l.name);
  const headRefName = item.head?.ref;
  const authorClass = classifyAuthor({ author: item.user?.login, labels, headRefName });
  // Bookkeeping PRs (metrics/ etc.) sit open for hours by design; counting them as
  // "human" inflated the human p90 (#8068). Bot classes keep their own buckets.
  if (
    authorClass === "human" &&
    isBookkeepingPr({ author: item.user?.login, labels, headRefName })
  ) {
    return null;
  }
  const minutes = minutesBetween(item.created_at, mergedAt);
  if (!Number.isFinite(minutes)) return null;
  return {
    number: item.number,
    authorClass,
    openToMergeMin: round1(minutes),
  };
}

/** `pulls` has no server-side merged filter, so the window is applied here. */
export function mergedWithin(item, days, now) {
  const mergedMs = Date.parse(item?.merged_at ?? "");
  return Number.isFinite(mergedMs) && mergedMs >= now.getTime() - days * 86_400_000;
}

/** @param {object} run one `workflow_runs[]` entry; null unless success/failure */
export function normalizeCiRun(run, extras = {}) {
  if (run?.conclusion !== "success" && run?.conclusion !== "failure") return null;
  const wall = minutesBetween(run.run_started_at, run.updated_at);
  if (!Number.isFinite(wall)) return null;
  return { id: run.id, wallMin: round1(wall), touchedLockfile: null, jobs: [], ...extras };
}

/**
 * Runs to measure push -> CI Gate on: success/failure only (so cancelled runs use
 * no slots) and first attempts only (a re-run keeps the first attempt's
 * `created_at` while the jobs endpoint returns the latest attempt's CI Gate),
 * then every ceil(n/max)-th run of the newest-first list, so the sample spans the
 * whole window.
 * @param {Array<{ conclusion?: string, run_attempt?: number }>} runs newest first
 */
export function selectGateSample(runs, max) {
  const eligible = runs.filter(
    (r) => (r.conclusion === "success" || r.conclusion === "failure") && (r.run_attempt ?? 1) <= 1
  );
  const step = Math.max(1, Math.ceil(eligible.length / max));
  return eligible.filter((_, i) => i % step === 0);
}

/**
 * Push -> CI Gate for one run (ADR-036): `CI Gate` completed_at minus the run's
 * created_at, plus the share of that spent waiting for the first job to start.
 * Null when CI Gate never completed (cancelled, skipped, in flight).
 * @param {{ created_at: string }} run
 * @param {Array<{ name: string, started_at?: string|null, completed_at?: string|null }>} jobs
 */
export function pushToGate(run, jobs) {
  const gate = jobs.find((j) => j.name === GATE_JOB_NAME);
  if (!gate?.completed_at) return null;
  const gateMin = minutesBetween(run.created_at, gate.completed_at);
  if (!Number.isFinite(gateMin) || gateMin <= 0) return null;
  const starts = jobs.map((j) => Date.parse(j.started_at ?? "")).filter(Number.isFinite);
  const queueMin = starts.length
    ? (Math.min(...starts) - Date.parse(run.created_at)) / MS_PER_MIN
    : 0;
  return {
    gateMin: round1(gateMin),
    queueShare: Math.round(Math.min(1, Math.max(0, queueMin / gateMin)) * 100) / 100,
  };
}

function summarizePushToGate(gateRuns, ciRuns) {
  const measured = gateRuns.filter(Boolean);
  const times = measured.map((g) => g.gateMin);
  const shareSum = measured.reduce((sum, g) => sum + g.queueShare, 0);
  const byName = new Map();
  for (const run of ciRuns) {
    for (const job of run.jobs ?? []) {
      byName.set(job.name, [...(byName.get(job.name) ?? []), job.durationMin]);
    }
  }
  const slowestJobs = [...byName]
    .map(([name, d]) => ({ name, medianMin: percentile(d, 50) }))
    .sort((a, b) => b.medianMin - a.medianMin || (a.name < b.name ? -1 : 1))
    .slice(0, 3);
  return {
    runs: measured.length,
    skipped: gateRuns.length - measured.length,
    p50: percentile(times, 50),
    p90: percentile(times, 90),
    queueShare: measured.length ? Math.round((shareSum / measured.length) * 1000) / 1000 : 0,
    slowestJobs,
  };
}

function summarizeClass(prs) {
  const times = prs.map((p) => p.openToMergeMin);
  const slowest = [...prs]
    .sort((a, b) => b.openToMergeMin - a.openToMergeMin)
    .slice(0, 3)
    .map((p) => p.number);
  return {
    count: prs.length,
    p50: percentile(times, 50),
    p90: percentile(times, 90),
    max: times.length ? Math.max(...times) : 0,
    slowest,
  };
}

function slowestJob(ciRuns) {
  const byName = new Map();
  for (const run of ciRuns) {
    for (const job of run.jobs ?? []) {
      byName.set(job.name, [...(byName.get(job.name) ?? []), job.durationMin]);
    }
  }
  let best = null;
  for (const [name, durations] of byName) {
    const medianMin = percentile(durations, 50);
    // Ties go to the alphabetically first name so the result never depends on run order.
    const wins =
      best === null ||
      medianMin > best.medianMin ||
      (medianMin === best.medianMin && name < best.name);
    if (wins) best = { name, medianMin };
  }
  return best;
}

/**
 * @param {{ prs: Array<{number:number,authorClass:string,openToMergeMin:number}>,
 *   ciRuns: Array<{wallMin:number,touchedLockfile:boolean|null,jobs:Array<{name:string,durationMin:number}>}>,
 *   protection: { strict?: boolean } | null }} input
 */
export function summarizeSdlcSpeed({ prs, ciRuns, protection, gateRuns = [] }) {
  const byClass = Object.fromEntries(
    AUTHOR_CLASSES.map((c) => [c, summarizeClass(prs.filter((p) => p.authorClass === c))])
  );
  const walls = ciRuns.map((r) => r.wallMin);
  // null = not sampled (resolving files costs API calls); excluded from the denominator.
  const sampled = ciRuns.filter((r) => r.touchedLockfile !== null);
  const locked = sampled.filter((r) => r.touchedLockfile).length;
  const gateSummary = summarizePushToGate(gateRuns, ciRuns);
  return {
    prs: { total: prs.length, byClass },
    ci: {
      runs: ciRuns.length,
      p50: percentile(walls, 50),
      p90: percentile(walls, 90),
      slowestJob: slowestJob(ciRuns),
      lockfileShare: sampled.length ? Math.round((locked / sampled.length) * 100) / 100 : 0,
    },
    pushToGate: gateSummary,
    // Absolute ADR-036 rule, next to the relative regression rules; "max" means a
    // p90 of exactly the ceiling still passes. An empty window never breaches.
    absoluteBreach: gateSummary.runs > 0 && gateSummary.p90 > CI_PUSH_TO_GATE_P90_MAX_MIN,
    mainStrict: typeof protection?.strict === "boolean" ? protection.strict : null,
    // Branch protection needs Administration:read, which an Actions GITHUB_TOKEN
    // lacks — a null here is an explicit "could not read", never a guess.
    mainStrictSource: typeof protection?.strict === "boolean" ? "protection" : "unavailable",
  };
}

/** Regression proposals comparing two summaries; a missing/zero baseline never proposes. */
export function detectSdlcRegressions(current, previous) {
  if (!previous) return [];
  const proposals = [];
  for (const cls of AUTHOR_CLASSES) {
    const now = current.prs?.byClass?.[cls]?.p90 ?? 0;
    const before = previous.prs?.byClass?.[cls]?.p90 ?? 0;
    // Both weeks must clear the sample floor: a p90 drawn from a handful of
    // PRs is that week's slowest PR, not a statistic about flow.
    const nowCount = current.prs?.byClass?.[cls]?.count ?? 0;
    const beforeCount = previous.prs?.byClass?.[cls]?.count ?? 0;
    if (nowCount < MIN_CLASS_P90_SAMPLE || beforeCount < MIN_CLASS_P90_SAMPLE) continue;
    if (before > 0 && now >= before * CLASS_P90_REGRESSION) {
      const slowest = (current.prs.byClass[cls].slowest ?? []).map((n) => `#${n}`).join(", ");
      proposals.push({
        title: `sdlc-speed: ${cls} PR p90 open-to-merge regressed week over week`,
        body: `${cls} open-to-merge p90 went ${before} -> ${now} min (threshold +50%). Slowest: ${slowest || "n/a"}.\n\nSource: \`node scripts/collect-sdlc-speed.mjs\` (#6654).`,
      });
    }
  }
  const ciNow = current.ci?.p50 ?? 0;
  const ciBefore = previous.ci?.p50 ?? 0;
  if (ciBefore > 0 && ciNow >= ciBefore * CI_P50_REGRESSION) {
    proposals.push({
      title: "sdlc-speed: ci.yml p50 wall time regressed week over week",
      body: `ci.yml pull_request wall-clock p50 went ${ciBefore} -> ${ciNow} min (threshold +30%).\n\nSource: \`node scripts/collect-sdlc-speed.mjs\` (#6654).`,
    });
  }
  return proposals;
}

/**
 * Baseline for the regression comparison (#8418): the latest recorded row whose
 * window ends on or before today's window starts. Rows are one window apart at
 * minimum, so a re-run a day later (11-05 -> 11-06, both 7-day windows sharing
 * 6 days of PRs) is never read as week-over-week movement. Null = no honest
 * baseline yet, which suppresses proposals.
 */
export function selectBaseline(rows, date, days) {
  const windowStartMs = Date.parse(date) - days * 86_400_000;
  let best = null;
  for (const r of rows) {
    if (r?.sensor !== SENSOR || r.available !== true) continue;
    const endMs = Date.parse(r.date);
    if (!Number.isFinite(endMs) || endMs > windowStartMs) continue;
    if (best === null || r.date > best.date) best = r;
  }
  return best;
}

/** Latest healthy, recorded sdlcSpeed row's date; null when none exists. */
export function latestSdlcSpeedDate(rows) {
  let best = null;
  for (const r of rows) {
    if (r?.sensor !== SENSOR || r.available !== true || !r.date) continue;
    if (best === null || r.date > best) best = r.date;
  }
  return best;
}

/**
 * Whether today's run should collect+record the weekly sdlcSpeed row (#9236).
 * Monday keeps the one-row-per-week cadence #6654 intended.
 *
 * Self-heal clause: the automation PR (`automation/metrics-collectors`) can
 * still be open when the next day's scheduled run checks out a fresh `main`
 * and force-pushes a new diff off it, silently dropping Monday's uncommitted
 * sdlcSpeed row before it ever merges (#9236 root cause). `rows` is read from
 * that same fresh checkout, so once the latest row actually merged into
 * `main` is already a full `days` window old, collect again today instead of
 * waiting for the next Monday.
 */
export function isSdlcSpeedDue({ rows, date, days }) {
  const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0=Sun, 1=Mon
  if (dayOfWeek === 1) return true;
  const latest = latestSdlcSpeedDate(rows);
  if (latest === null) return true;
  const ageDays = (Date.parse(date) - Date.parse(latest)) / 86_400_000;
  return ageDays >= days;
}

/** At most one proposal per run, and none whose title matches an open issue. */
export function dedupeProposals(proposals, openTitles) {
  const open = new Set(openTitles);
  return proposals.filter((p) => !open.has(p.title)).slice(0, 1);
}

/**
 * Replace-or-append a row keyed by (sensor, date). Same contract as
 * record-queue-efficiency's upsert, redefined here because importing that
 * module drags in @mbe/gh-client (needs a build) for a 10-line helper.
 */
export function upsertSensorRow(jsonlText, entry) {
  const kept = jsonlText
    .split("\n")
    .filter((l) => l.trim() !== "")
    .filter((l) => {
      try {
        const row = JSON.parse(l);
        return !(row.sensor === entry.sensor && row.date === entry.date);
      } catch {
        return true; // never drop a line we cannot parse
      }
    });
  return [...kept, JSON.stringify(entry)].join("\n") + "\n";
}

// ── I/O (CLI only) ───────────────────────────────────────────────────────

/**
 * A report costs ~60 paid `gh` calls, and one transient 5xx anywhere in them used to
 * throw straight out of the collector and lose the whole run (#10009). These delays
 * ride out that class of failure; three attempts at most, so a hard outage still fails
 * rather than hanging a routine.
 */
const GH_RETRY_DELAYS_MS = [1000, 3000, 9000];

/**
 * Whether a failed `gh` invocation is worth retrying, read off its output.
 *
 * `gh` prints the response body and then its own `gh: <reason> (HTTP <code>)` line, so
 * the LAST status in the text is the real one. A 4xx is deterministic — retrying a 403
 * or 404 only spends three paid calls to fail identically — while a 5xx is transient.
 * A transport failure (`Get "https://…": Bad Gateway`, a reset, a proxy refusal) carries
 * no `(HTTP nnn)` token at all, so no status means retry.
 */
export function isTransientGhFailure(output) {
  const statuses = String(output ?? "").match(/\(HTTP (\d{3})\)/g);
  if (!statuses) return true;
  const last = statuses[statuses.length - 1].match(/(\d{3})/)[1];
  return Number(last) >= 500;
}

const sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

const runGh = (args) =>
  execFileSync("gh", args, { encoding: "utf-8", maxBuffer: 256 * 1024 * 1024 });

/**
 * `gh` with a bounded retry on transient failures. `run`, `sleep` and `delays` exist so
 * the retry policy is testable without shelling out or waiting.
 */
export function gh(args, { run = runGh, sleep = sleepSync, delays = GH_RETRY_DELAYS_MS } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return run(args);
    } catch (error) {
      // stdio is piped, so stderr holds the `(HTTP nnn)` line; fall back to the message,
      // which execFileSync builds from the command plus that same stderr.
      const output = `${error?.stderr ?? ""}\n${error?.message ?? ""}`;
      if (attempt >= delays.length || !isTransientGhFailure(output)) throw error;
      sleep(delays[attempt]);
    }
  }
}

/**
 * `gh api --paginate` follows the Link header, whose next-page URL is the
 * numeric `repositories/{id}/...` form the Claude Code Remote proxy answers 403
 * to. Page explicitly instead; `jq` must emit exactly one line per item.
 */
export function ghPaged(path, jq, perPage = 100) {
  const out = [];
  for (let page = 1; ; page++) {
    const chunk = gh([
      "api",
      `${path}${path.includes("?") ? "&" : "?"}per_page=${perPage}&page=${page}`,
      "--jq",
      jq,
    ])
      .split("\n")
      .filter((l) => l.trim());
    out.push(...chunk);
    if (chunk.length < perPage) return out;
  }
}

const lines = (text) =>
  text
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));

/**
 * Merged PRs from the repo-scoped `pulls` endpoint (`search/*` answers 403 in
 * Claude Code Remote). Paged most-recently-updated first; `updated_at` is never
 * earlier than `merged_at`, so once a page's oldest entry was last updated before
 * the window starts nothing later in the listing can have merged inside it.
 */
function fetchPrs(days, now) {
  const windowStartMs = now.getTime() - days * 86_400_000;
  const merged = [];
  for (let page = 1; ; page++) {
    const batch = JSON.parse(
      gh([
        "api",
        `repos/{owner}/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`,
      ])
    );
    merged.push(...batch.filter((p) => mergedWithin(p, days, now)));
    const oldestMs = Math.min(...batch.map((p) => Date.parse(p.updated_at)));
    if (batch.length < 100 || oldestMs < windowStartMs) break;
  }
  return merged.map(normalizePull).filter(Boolean);
}

function fetchCiRuns(days, now) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const path = `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?event=pull_request&created=>=${since}`;
  const out = ghPaged(
    path,
    ".workflow_runs[] | {id,conclusion,run_attempt,created_at,run_started_at,updated_at,sha:.head_sha,pr:(.pull_requests[0].number // null)}"
  ).join("\n");
  const runs = lines(out);
  const fileCache = new Map();
  // A merged PR's branch is usually deleted, which empties the run's
  // `pull_requests` (62% of runs) — recover the PR from the head commit.
  const prFor = (run) => {
    if (run.pr !== null) return run.pr;
    const found = gh([
      "api",
      `repos/{owner}/{repo}/commits/${run.sha}/pulls`,
      "--jq",
      ".[0].number // empty",
    ]).trim();
    return found ? Number(found) : null;
  };
  const touchesLock = (n) => {
    if (n === null) return null;
    if (!fileCache.has(n)) {
      const files = ghPaged(`repos/{owner}/{repo}/pulls/${n}/files`, ".[].filename").join("\n");
      fileCache.set(n, files.split("\n").includes(LOCKFILE));
    }
    return fileCache.get(n);
  };
  const gateRuns = [];
  const sampled = new Set(selectGateSample(runs, MAX_JOB_SAMPLES).map((r) => r.id));
  const ciRuns = runs
    .map((run, i) => {
      const extras = i < MAX_LOCKFILE_SAMPLES ? { touchedLockfile: touchesLock(prFor(run)) } : {};
      if (sampled.has(run.id)) {
        const all = lines(
          gh([
            "api",
            `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?per_page=100`,
            "--jq",
            ".jobs[] | {name,conclusion,started_at,completed_at}",
          ])
        );
        gateRuns.push(pushToGate(run, all));
        extras.jobs = all
          .filter((j) => j.conclusion === "success" || j.conclusion === "failure")
          .map((j) => ({
            name: j.name,
            durationMin: round1(minutesBetween(j.started_at, j.completed_at)),
          }));
      }
      return normalizeCiRun(run, extras);
    })
    .filter(Boolean);
  return { ciRuns, gateRuns };
}

function fetchProtection() {
  try {
    return JSON.parse(
      gh(["api", "repos/{owner}/{repo}/branches/main/protection/required_status_checks"])
    );
  } catch {
    return null; // unknown, reported as mainStrict: null — never guessed
  }
}

function readRows(path) {
  return existsSync(path) ? lines(readFileSync(path, "utf-8")) : [];
}

function openReadyTitles() {
  const out = ghPaged("repos/{owner}/{repo}/issues?state=open&labels=ready", ".[].title").join(
    "\n"
  );
  return out.split("\n").filter(Boolean);
}

function main(argv) {
  const dIdx = argv.indexOf("--days");
  const days = dIdx >= 0 ? Number(argv[dIdx + 1]) : 7;
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const path = resolvePath("process-metrics");

  // Cheap, network-free gate (#9236): decide whether today's run is due
  // without spending the API calls below. Checked against `main`'s actual
  // on-disk state, never the ephemeral automation PR branch.
  if (argv.includes("--check-due")) {
    process.stdout.write(
      isSdlcSpeedDue({ rows: readRows(path), date, days }) ? "true\n" : "false\n"
    );
    return;
  }

  const { ciRuns, gateRuns } = fetchCiRuns(days, now);
  const summary = summarizeSdlcSpeed({
    prs: fetchPrs(days, now),
    ciRuns,
    gateRuns,
    protection: fetchProtection(),
  });
  const prior = selectBaseline(readRows(path), date, days);
  const result = { date, days, ...summary };
  const record = argv.includes("--record");
  // A recorded row carries its proposals so the retro has them even where
  // this script cannot run (Claude Code Remote has no usable egress).
  if (record || argv.includes("--regressions")) {
    result.proposals = dedupeProposals(detectSdlcRegressions(summary, prior), openReadyTitles());
  }
  if (record) {
    const entry = {
      date,
      sensor: SENSOR,
      available: true,
      days,
      ...summary,
      proposals: result.proposals,
    };
    const existing = existsSync(path) ? readFileSync(path, "utf-8") : "";
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, upsertSensorRow(existing, entry), "utf-8");
  }
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
