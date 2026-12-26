/**
 * ACMM evals reader.
 *
 * Reads `metrics/acmm-evals.jsonl` and aggregates pass rate, median cost,
 * median turns, and per-model breakdown over a rolling window.
 *
 * Wired into `audit.js` (when other behavioral PRs land) as
 * `state.behavioral.evals`. Until then, stand-alone reader callable from
 * `scripts/acmm/evals/index.js --report`.
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { classifyEvalsReading } from "./evals-freshness.js";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { resolveDataFile } from "../../../scripts/metrics-store.mjs";

/**
 * @typedef {Object} EvalsSummary
 * @property {number}  n                  Runs in the window
 * @property {number}  passRate           0..1
 * @property {number}  medianScore        0..1
 * @property {number|null} medianCostUsd
 * @property {number|null} medianTurns
 * @property {number}  windowDays
 * @property {string|null} lastRun        ISO timestamp of most recent run
 * @property {Record<string, { n: number, passRate: number, medianScore: number }>} perModel
 * @property {"green"|"yellow"|"red"|"unknown"} status
 * @property {import("./evals-freshness.js").EvalsFreshnessState} freshness
 *           What the corpus evidences — `never-run` (no rows at all) vs
 *           `stale` (rows exist, all older than the window) vs `current`.
 *           Both empty cases used to collapse to the same `n: 0` summary
 *           (#4199).
 */

/**
 * Aggregate eval results from JSONL.
 * @param {string} cwd
 * @param {{ path?: string, windowDays?: number, now?: Date }} [opts]
 * @returns {EvalsSummary}
 */
export function measureEvals(cwd, opts = {}) {
  const path = opts.path
    ? join(cwd, opts.path)
    : resolveDataFile("acmm-evals.jsonl", { root: cwd });
  const windowDays = opts.windowDays ?? 30;
  const now = opts.now ?? new Date();

  if (!existsSync(path)) return emptySummary(windowDays, null, now);

  const lines = readFileSync(path, "utf-8")
    .split("\n")
    .filter((l) => l.trim().length > 0);

  /** @type {import("./evals/schema.js").EvalResult[]} */
  const rows = [];
  for (const line of lines) {
    try {
      rows.push(JSON.parse(line));
    } catch {
      // skip malformed line
    }
  }
  return summarizeRuns(rows, windowDays, now);
}

/**
 * Aggregate the judged tasks in `metrics/eval-reports.jsonl`, the file the
 * weekly `agent-eval` run writes. A task counts only when an LLM judge scored
 * it: rows written before the judge existed carry no `judgeResult`, and a task
 * whose judge could not run (`evaluationFailed`) was scored as a fail without
 * evidence. Counting either would publish a pass rate that measures nothing
 * (#7581). With no judged task the summary is `never-run`, never a 0%.
 *
 * Each judged task becomes one run; the adapter stands in for the model, which
 * reports do not record per task.
 *
 * @param {string} cwd
 * @param {{ path?: string, windowDays?: number, now?: Date }} [opts]
 * @returns {EvalsSummary}
 */
export function measureJudgedEvals(cwd, opts = {}) {
  const path = opts.path
    ? join(cwd, opts.path)
    : resolveDataFile("eval-reports.jsonl", { root: cwd });
  const windowDays = opts.windowDays ?? 30;
  const now = opts.now ?? new Date();

  if (!existsSync(path)) return emptySummary(windowDays, null, now);

  /** @type {import("./evals/schema.js").EvalResult[]} */
  const rows = [];
  for (const line of readFileSync(path, "utf-8").split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const report = JSON.parse(line);
      for (const t of report.tasks ?? []) {
        if (!t.judgeResult || t.judgeResult.evaluationFailed) continue;
        rows.push({
          timestamp: report.timestamp,
          taskId: t.taskId,
          model: report.adapter ?? "unknown",
          success: t.passed === true,
          score: t.score,
          costUsd: t.costUsd,
          numTurns: t.turns,
        });
      }
    } catch {
      continue; // skip malformed line
    }
  }
  return summarizeRuns(rows, windowDays, now);
}

/**
 * @param {import("./evals/schema.js").EvalResult[]} rows
 * @param {number} windowDays
 * @param {Date} now
 * @returns {EvalsSummary}
 */
function summarizeRuns(rows, windowDays, now) {
  const cutoff = now.getTime() - windowDays * 24 * 60 * 60 * 1000;
  /** @type {import("./evals/schema.js").EvalResult[]} */
  const runs = [];
  // Newest timestamp across ALL parseable rows, in-window or not. Carrying it
  // past the window filter is what lets an empty window say *why* it is empty:
  // "the harness ran in May and stopped" instead of "no data" (#4199).
  let newestOverall = null;
  for (const r of rows) {
    const ts = Date.parse(r.timestamp);
    if (Number.isNaN(ts)) continue;
    if (newestOverall === null || r.timestamp > newestOverall) newestOverall = r.timestamp;
    if (ts < cutoff) continue;
    runs.push(r);
  }

  if (runs.length === 0) return emptySummary(windowDays, newestOverall, now);

  const passes = runs.filter((r) => r.success).length;
  const passRate = round4(passes / runs.length);
  const medianScore = round4(median(runs.map((r) => r.score)));
  const costs = runs.map((r) => r.costUsd).filter((c) => typeof c === "number");
  const turns = runs.map((r) => r.numTurns).filter((t) => typeof t === "number");
  const lastRun = runs.reduce(
    (latest, r) => (r.timestamp > latest ? r.timestamp : latest),
    /** @type {string} */ (runs[0].timestamp)
  );

  /** @type {Record<string, import("./evals/schema.js").EvalResult[]>} */
  const byModel = {};
  for (const r of runs) {
    (byModel[r.model] ??= []).push(r);
  }
  const perModel = Object.fromEntries(
    Object.entries(byModel).map(([model, rs]) => [
      model,
      {
        n: rs.length,
        passRate: round4(rs.filter((r) => r.success).length / rs.length),
        medianScore: round4(median(rs.map((r) => r.score))),
      },
    ])
  );

  return withFreshness(
    {
      n: runs.length,
      passRate,
      medianScore,
      medianCostUsd: costs.length > 0 ? round4(median(/** @type {number[]} */ (costs))) : null,
      medianTurns: turns.length > 0 ? round4(median(/** @type {number[]} */ (turns))) : null,
      windowDays,
      lastRun,
      perModel,
      status: gradeStatus(passRate, runs.length),
    },
    now
  );
}

/**
 * @param {number} windowDays
 * @param {string|null} lastRun Newest run in the corpus, even when it falls
 *   outside the window — the difference between `stale` and `never-run`.
 * @param {Date} now
 * @returns {EvalsSummary}
 */
function emptySummary(windowDays, lastRun, now) {
  return withFreshness(
    {
      n: 0,
      passRate: 0,
      medianScore: 0,
      medianCostUsd: null,
      medianTurns: null,
      windowDays,
      lastRun,
      perModel: {},
      status: "unknown",
    },
    now
  );
}

/**
 * Stamps a summary with its own freshness verdict, derived from the summary
 * rather than recomputed — so the reader and every display site can never
 * disagree about whether a number is current (#4199).
 *
 * @param {Omit<EvalsSummary, "freshness">} summary
 * @param {Date} now
 * @returns {EvalsSummary}
 */
function withFreshness(summary, now) {
  const { state } = classifyEvalsReading(summary, { now, windowDays: summary.windowDays });
  return { ...summary, freshness: state };
}

/**
 * @param {number} passRate
 * @param {number} n
 * @returns {"green"|"yellow"|"red"|"unknown"}
 */
function gradeStatus(passRate, n) {
  if (n < 3) return "unknown"; // not enough signal
  if (passRate >= 0.8) return "green";
  if (passRate >= 0.5) return "yellow";
  return "red";
}

/** @param {number} n */
function round4(n) {
  return Math.round(n * 10000) / 10000;
}

/**
 * @param {number[]} xs
 * @returns {number}
 */
function median(xs) {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
