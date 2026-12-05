/**
 * Pure helper functions for the optimize-implement-queue daily skill.
 *
 * Responsibilities:
 *   - Build a process-metrics JSONL entry from a queueEfficiency sensor result.
 *   - Build a human-readable dated log entry for .claude/improvement-loop/log.md.
 *   - Build a regression issue body for GitHub issue creation.
 *   - Decide whether a flagged regression is real (difficulty-normalized check).
 *   - Append a log entry to the improvement-loop log (DI: dryRun flag).
 *
 * All functions are pure (except appendLogEntry which is DI-gated on dryRun).
 * No side effects — callers control all I/O.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// ── Pure helpers ──────────────────────────────────────────────────────────────

/**
 * Difficulty-normalization threshold.
 * When >80% of merged PRs are size:xl the expected composite is lower — we
 * require a larger regression delta before treating it as real.
 */
const XL_DOMINANT_THRESHOLD = 0.8;
const XL_DOMINANT_MIN_COMPOSITE_DROP = 0.1;

/**
 * Compute the fraction of merged PRs that are size:xl.
 *
 * @param {Record<string, { count: number }>} distribution
 * @returns {number} 0–1
 */
function xlFraction(distribution) {
  if (!distribution || Object.keys(distribution).length === 0) return 0;
  const totalCount = Object.values(distribution).reduce((s, t) => s + (t.count ?? 0), 0);
  if (totalCount === 0) return 0;
  const xlCount = distribution["size:xl"]?.count ?? 0;
  return xlCount / totalCount;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Build a process-metrics JSONL entry from a queueEfficiency sensor result.
 * This entry is appended to the process-metrics store.
 *
 * When the sensor is unavailable, the row carries the collector's `reason`
 * code (see `classifyUnavailableReason` in `collect-queue-efficiency.mjs`)
 * rather than a bare `available: false` — a bare boolean is what let this
 * routine run for three weeks without a single usable number (#4044).
 *
 * @param {string} date - ISO date (YYYY-MM-DD)
 * @param {{ available: boolean, reason?: string, composite?: number, sub_metrics?: object, regressions?: Array }} sensorResult
 * @returns {object}
 */
export function buildQueueEfficiencyProcessEntry(date, sensorResult) {
  if (!sensorResult?.available) {
    return {
      date,
      sensor: "queueEfficiency",
      available: false,
      reason: sensorResult?.reason ?? "unknown",
      // The reason code alone left 10 days of `query_error` rows undiagnosable (#6312).
      ...(sensorResult?.error ? { error: String(sensorResult.error).slice(0, 500) } : {}),
    };
  }

  return {
    date,
    sensor: "queueEfficiency",
    available: true,
    composite: sensorResult.composite ?? null,
    sub_metrics: sensorResult.sub_metrics ?? null,
    regression_count: (sensorResult.regressions ?? []).length,
  };
}

/**
 * Build a dated markdown log entry for .claude/improvement-loop/log.md.
 *
 * @param {string} date - ISO date (YYYY-MM-DD)
 * @param {{ available: boolean, reason?: string, composite?: number, regressions?: Array, distribution?: object, baseline?: object }} sensorResult
 * @param {number} issueCount - number of issues filed this run
 * @returns {string}
 */
export function buildOptimizeLogEntry(date, sensorResult, issueCount) {
  const lines = [`## ${date}`];
  lines.push("");

  if (!sensorResult?.available) {
    // Carries the collector's reason code (#4044) — "unavailable" alone read
    // identically whether GitHub rejected the credential, the endpoint was
    // unreachable, or there was genuinely no PR activity this week.
    const reason = sensorResult?.reason ?? "unknown";
    lines.push(`**queueEfficiency:** unavailable (${reason})`);
    lines.push(`**Issues filed:** 0`);
    lines.push("");
    return lines.join("\n");
  }

  const regressions = sensorResult.regressions ?? [];
  const status =
    regressions.length === 0 ? "healthy" : `${regressions.length} regression(s) detected`;
  const composite = sensorResult.composite != null ? sensorResult.composite.toFixed(3) : "n/a";
  const baseline =
    sensorResult.baseline?.composite_median != null
      ? sensorResult.baseline.composite_median.toFixed(3)
      : "n/a";

  lines.push(`**queueEfficiency:** composite ${composite} (baseline ${baseline}) — ${status}`);

  const dist = sensorResult.distribution ?? {};
  const tierSummary = Object.entries(dist)
    .map(([tier, info]) => `${tier}:${info.count}`)
    .join(", ");
  if (tierSummary) {
    lines.push(`**Difficulty distribution:** ${tierSummary}`);
  }

  lines.push(`**Issues filed:** ${issueCount}`);

  if (regressions.length > 0) {
    lines.push("**Regressions:**");
    for (const r of regressions) {
      lines.push(
        `  - ${r.metric}: ${r.current} (was ${r.baseline ?? r.previous ?? "n/a"}, Δ${r.delta ?? ""}) [${r.severity}]`
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Build a GitHub issue body for a queue-efficiency regression.
 * Body follows the learning-loop issue format: self-contained acceptance criteria.
 *
 * @param {{ sensor: string, metric: string, current: number, baseline?: number, delta?: number, severity: string }} regression
 * @param {{ sub_metrics?: object, distribution?: object }} sensorResult
 * @returns {string}
 */
export function buildRegressionIssueBody(regression, sensorResult) {
  const dist = sensorResult?.distribution ?? {};
  const tierRows = Object.entries(dist)
    .map(
      ([tier, info]) => `| ${tier} | ${info.count} | ${info.avg_commits} | ${info.avg_ttm_hours}h |`
    )
    .join("\n");

  const distSection = tierRows
    ? `\n## Difficulty Distribution (Goodhart guard)\n\n| Tier | Count | Avg commits | Avg TTM |\n|------|-------|-------------|--------|\n${tierRows}\n`
    : "";

  // A trend regression carries `previous` (the window's first reading), not `baseline`.
  const baseline = regression.baseline ?? regression.previous;
  const isReviewTrend = regression.metric === "review_coverage_trend";
  const criteria = isReviewTrend
    ? `- [ ] \`review_coverage\` stops declining and recovers to ≥ ${baseline ?? "the window's starting value"}
- [ ] Verified by next optimize-implement-queue run (\`review_coverage_trend\` regression clears)
- [ ] Root cause identified (reviewer dispatch skipped, review gate narrowed, or PRs bypassing review)`
    : `- [ ] \`${regression.metric}\` returns to baseline level or better (≥ ${baseline ?? "previous value"})
- [ ] Verified by next optimize-implement-queue run (composite regression clears)
- [ ] Root cause identified (agent/prompt quality vs harder issues; use async eval to distinguish)`;

  return `## Regression Detected

**Sensor:** ${regression.sensor}
**Metric:** ${regression.metric}
**Current:** ${regression.current}
**Baseline:** ${baseline ?? "n/a"}
**Delta:** ${regression.delta ?? "n/a"}
**Severity:** ${regression.severity}
${distSection}
## Acceptance Criteria

${criteria}

## Notes

- **Do NOT** run \`mbe agent eval\` synchronously — file a separate \`eval\` task if agent/prompt quality is suspected
- Difficulty-normalization is applied: regressions driven by size:xl-heavy weeks require a larger drop to flag
- Phase-2 auto-tuning (guard-railed model-routing tier adjustment via \`scripts/threshold-tuner.mjs\`) is NOT yet built — manual review required for now

_Detected by [optimize-implement-queue](../../.claude/skills/optimize-implement-queue/SKILL.md) daily skill_`;
}

/**
 * Decide whether a queueEfficiency sensor result represents a real regression,
 * accounting for difficulty normalization.
 *
 * Difficulty-normalization rule:
 *   If >80% of merged PRs in the current window are size:xl, the expected
 *   composite score is lower. We require a composite drop > 10% (not just
 *   the default 5%) before treating it as a real regression.
 *
 * @param {{ available: boolean, regressions?: Array, distribution?: object, composite?: number, baseline?: object }} sensorResult
 * @returns {boolean}
 */
export function isRealRegression(sensorResult) {
  if (!sensorResult?.available) return false;
  const regressions = sensorResult.regressions ?? [];
  if (regressions.length === 0) return false;

  // Check difficulty normalization: if xl-dominant, require larger composite drop.
  // It only discounts the composite; any other metric's regression (e.g.
  // review_coverage_trend, #8186) is real on its own.
  const xl = xlFraction(sensorResult.distribution ?? {});
  if (xl > XL_DOMINANT_THRESHOLD && regressions.every((r) => r.metric === "composite")) {
    const compositeRegression = regressions.find((r) => r.metric === "composite");
    if (compositeRegression) {
      const dropMagnitude = Math.abs(compositeRegression.delta ?? 0);
      // Only flag if the drop exceeds the normalized threshold.
      if (dropMagnitude < XL_DOMINANT_MIN_COMPOSITE_DROP) return false;
    }
  }

  return true;
}

/**
 * Append a log entry to the improvement-loop log file.
 * Creates parent directories if they don't exist.
 * In dry-run mode, does nothing.
 *
 * @param {string} logPath - Absolute path to the log file.
 * @param {string} entry - Markdown text to append.
 * @param {boolean} dryRun - If true, skip all file writes.
 */
export function appendLogEntry(logPath, entry, dryRun) {
  if (dryRun) return;

  mkdirSync(dirname(logPath), { recursive: true });

  if (existsSync(logPath)) {
    // Read current content to check if we need a separator.
    const current = readFileSync(logPath, "utf-8");
    // Ensure entries are separated by a blank line.
    const separator = current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n";
    appendFileSync(logPath, separator + entry);
  } else {
    writeFileSync(logPath, entry, "utf-8");
  }
}

// ── Context budget ───────────────────────────────────────────────────────────

const CONTEXT_WINDOW_DAYS = 7;
const CONTEXT_REGRESSION_RATIO = 0.2;
const CONTEXT_MIN_ROWS = 5;
const MS_PER_DAY = 86_400_000;

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarize(rows) {
  return { count: rows.length, median: median(rows.map((r) => r.subagent_tokens)) };
}

/** Whole days between a row's claim (or merge) date and `today`; null if undated. */
function ageInDays(row, today) {
  const stamp = row.claimed_at ?? row.merged_at;
  if (!stamp) return null;
  return Math.round((Date.parse(today) - Date.parse(stamp.slice(0, 10))) / MS_PER_DAY);
}

/**
 * Trend worker token spend: the last 7 days against the 7 before.
 * One row is one worker (a batched worker's tokens sit on its first row, #10188),
 * and rows without tokens (GitHub backfill, #5921) are skipped.
 *
 * @param {{ rows: object[], today: string }} input - today is YYYY-MM-DD
 */
export function buildContextReport({ rows, today }) {
  const dated = rows
    .filter((r) => r.subagent_tokens > 0)
    .map((r) => ({ row: r, age: ageInDays(r, today) }))
    .filter(({ age }) => age !== null && age >= 0);
  const between = (from, to) =>
    dated.filter(({ age }) => age >= from && age < to).map(({ row }) => row);

  const recentRows = between(0, CONTEXT_WINDOW_DAYS);
  const recent = summarize(recentRows);
  const prior = summarize(between(CONTEXT_WINDOW_DAYS, CONTEXT_WINDOW_DAYS * 2));
  const change =
    recent.median !== null && prior.median !== null
      ? (recent.median - prior.median) / prior.median
      : null;
  const tiers = [...new Set(recentRows.map((r) => r.model_tier ?? "unknown"))];
  const [top] = [...recentRows].sort((a, b) => b.subagent_tokens - a.subagent_tokens);

  return {
    recent,
    prior,
    change,
    regressed:
      change !== null && recent.count >= CONTEXT_MIN_ROWS && change >= CONTEXT_REGRESSION_RATIO,
    byTier: Object.fromEntries(
      tiers.map((tier) => [
        tier,
        summarize(recentRows.filter((r) => (r.model_tier ?? "unknown") === tier)),
      ])
    ),
    largest: top ? { pr_number: top.pr_number, subagent_tokens: top.subagent_tokens } : null,
  };
}

/**
 * Byte size of each prompt file the queue loads, largest first.
 *
 * @param {string[]} paths
 * @param {{ readFile?: (path: string) => string }} [deps]
 */
export function measurePromptSizes(paths, { readFile = (p) => readFileSync(p, "utf-8") } = {}) {
  const results = paths.map((path) => {
    try {
      return { path, bytes: Buffer.byteLength(readFile(path), "utf-8") };
    } catch (error) {
      // Reported as `missing` in the log line, so an unread file never reads as small.
      return { path, bytes: null, error };
    }
  });
  const files = results
    .filter((r) => r.bytes !== null)
    .map(({ path, bytes }) => ({ path, bytes }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
    files,
    missing: results.filter((r) => r.bytes === null).map((r) => r.path),
  };
}

/** One markdown line for the dated improvement-log entry. */
export function buildContextLogLine(report, promptSizes) {
  const thousands = (n) => `${Math.round(n / 1000)}k`;
  const { recent, prior, change, regressed } = report;
  const trend =
    change === null
      ? ""
      : ` (prior ${thousands(prior.median)}, ${change >= 0 ? "+" : ""}${Math.round(change * 100)}%${regressed ? ", REGRESSED" : ""})`;
  const tokens =
    recent.count === 0
      ? `no token rows in the last ${CONTEXT_WINDOW_DAYS} days`
      : `median ${thousands(recent.median)} tokens/worker, n=${recent.count}${trend}`;
  const unread = promptSizes.missing.length;
  const suffix = unread ? ` (${unread} file${unread === 1 ? "" : "s"} unread)` : "";
  return `**context:** ${tokens} · prompt ${Math.round(promptSizes.totalBytes / 1000)} KB${suffix}`;
}
