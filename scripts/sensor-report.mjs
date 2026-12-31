#!/usr/bin/env node

/**
 * Unified sensor aggregation for the learning loop.
 *
 * Queries all available sensors, computes week-over-week deltas,
 * detects regressions, and writes a structured report.
 *
 * This is a thin CLI shim: it collects each registry sensor's data (IO),
 * hands it to the pure `buildReport`/`formatSensorDisplay` (build-sensor-report.mjs),
 * then prints/persists the result and exits. Adding a sensor — including one
 * with a regression threshold — means adding one entry to sensors-registry.mjs
 * (thresholds live on the entry, next to its `detectRegression`, and are
 * assembled here via `buildThresholds()`) — this file does not change.
 *
 * Usage:
 *   node scripts/sensor-report.mjs              # full report
 *   node scripts/sensor-report.mjs --dry-run    # print only, do not persist
 *   node scripts/sensor-report.mjs --json       # output raw JSON to stdout
 */

import { append, lastEntry, write, resolvePath } from "./metrics-store.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGhClient } from "@mbe/gh-client";
import {
  getReportSensors,
  safe,
  collectReportSensors,
  buildThresholds,
} from "./sensors-registry.mjs";
import { buildReport, formatSensorDisplay } from "./build-sensor-report.mjs";
import { buildHealthTrends, writeHealthTrends } from "./generate-health-trends.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const REPORT_PATH = resolvePath("sensor-report", { root: ROOT });

export const ENVIRONMENT_UNAVAILABLE_REASONS = new Set([
  "graphql_unavailable",
  "gh_binary_absent_no_credential",
  "credential_rejected",
]);

const DEFAULT_CARRY_OVER_MAX_AGE_MS = 48 * 60 * 60 * 1000;

/**
 * Reads the existing committed marketing sensor report, returning null when
 * missing or unparseable so first-run / corrupt-file cases degrade cleanly.
 *
 * @param {{ root?: string }} [opts]
 * @returns {object|null}
 */
export function readExistingMarketingReport({ root = ROOT } = {}) {
  const marketingPath = resolve(root, "apps/marketing/public/sensor-report.json");
  if (!existsSync(marketingPath)) return null;
  try {
    return JSON.parse(readFileSync(marketingPath, "utf-8"));
  } catch {
    return null;
  }
}

/**
 * Preserves a recent `available: true` reading when the current run failed
 * purely due to an environment constraint (no GraphQL, no credentials, or
 * rejected credential), stamping `carried_over: true` and preserving the
 * original `carried_over_from` timestamp so consecutive carry-overs never
 * reset the max-age clock (#13897). Once older than `maxAgeMs` (default 48h),
 * the current unavailable reading is kept as-is so outages surface honestly.
 *
 * @param {Record<string, object>} collectedSensors
 * @param {object|null|undefined} existingReport
 * @param {Date} [now]
 * @param {number} [maxAgeMs]
 * @returns {Record<string, object>}
 */
export function carryOverEnvironmentUnavailable(
  collectedSensors,
  existingReport,
  now = new Date(),
  maxAgeMs = DEFAULT_CARRY_OVER_MAX_AGE_MS
) {
  const result = {};
  for (const [key, reading] of Object.entries(collectedSensors)) {
    if (reading?.available === false && ENVIRONMENT_UNAVAILABLE_REASONS.has(reading.reason)) {
      const prior = existingReport?.sensors?.[key];
      const originTimestamp = prior?.carried_over_from ?? existingReport?.generated_at;
      const priorAt = Date.parse(originTimestamp ?? "");
      if (
        prior?.available === true &&
        Number.isFinite(priorAt) &&
        now.getTime() - priorAt <= maxAgeMs
      ) {
        result[key] = {
          ...prior,
          carried_over: true,
          carried_over_from: originTimestamp,
        };
        continue;
      }
    }
    result[key] = reading;
  }
  return result;
}

/**
 * Writes the same report to apps/marketing/public/sensor-report.json, right
 * after the metrics/sensor-report.json write, so the public AI-health page
 * (never refreshed by automation before #3659) always reflects the same
 * `generated_at` as the metrics copy. Root-injectable (mirrors
 * metrics-store.mjs's DI style) so tests never touch the real repo files.
 *
 * @param {object} report
 * @param {{ root?: string }} [opts]
 * @returns {string} the resolved marketing-copy file path
 */
export function writeMarketingCopy(report, { root = ROOT } = {}) {
  const marketingPath = resolve(root, "apps/marketing/public/sensor-report.json");
  mkdirSync(dirname(marketingPath), { recursive: true });
  writeFileSync(marketingPath, JSON.stringify(report, null, 2) + "\n");
  return marketingPath;
}

/**
 * Appends this run's sensor readings to the durable history (#3645). One
 * `{ date, sensors }` line per run — jsonl so `.gitattributes`' merge=union
 * covers concurrent local and cloud appends, unlike the whole-file
 * metrics/sensor-report.json snapshot, which stays latest-only and untracked.
 *
 * @param {object} report
 * @param {{ root?: string }} [opts]
 * @returns {string} the resolved history file path
 */
export function appendReportHistory(report, { root = ROOT } = {}) {
  return append(
    "sensor-report-history",
    { date: report.period.end, sensors: report.sensors },
    { root }
  );
}

/**
 * The previous run's sensor readings, read from the history tail. Null on the
 * first run — buildReport treats that as "no baseline", same as before.
 *
 * @param {{ root?: string }} [opts]
 * @returns {object|null}
 */
export function readPreviousSensors({ root = ROOT } = {}) {
  return lastEntry("sensor-report-history", { root })?.sensors ?? null;
}

function main() {
  const args = process.argv.slice(2);
  const DRY_RUN = args.includes("--dry-run");
  const JSON_ONLY = args.includes("--json");

  const now = new Date();
  // A week of PRs or issues is well past the 15 s default.
  const ghClient = createGhClient({ timeoutMs: 5 * 60 * 1000 });
  const ctx = { root: ROOT, now, ghClient };

  /* ── Collect (IO) — iterates the registry so adding a sensor needs no shim change ── */

  const collectedSensors = collectReportSensors(getReportSensors(), ctx);
  const existingReport = safe(() => readExistingMarketingReport({ root: ROOT }));
  const effectiveSensors = carryOverEnvironmentUnavailable(collectedSensors, existingReport, now);

  const previousSensors = safe(() => readPreviousSensors({ root: ROOT }));
  const report = buildReport(effectiveSensors, previousSensors, buildThresholds(), now);

  /* ── Output (IO) ──────────────────────────────────────────────────────── */

  if (JSON_ONLY) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    console.log(`\n📊 Sensor Report — ${report.period.start} to ${report.period.end}`);
    console.log(
      `   Sensors: ${report.summary.sensors_available}/${report.summary.sensors_total} available`
    );
    console.log(
      `   Status:  ${report.summary.regressions_detected > 0 ? `⚠️  ${report.summary.regressions_detected} regression(s)` : "✅ Healthy"}`
    );
    console.log();

    for (const line of formatSensorDisplay(report.sensors)) {
      console.log(`   ${line}`);
    }

    if (report.summary.regressions_detected > 0) {
      console.log("\n   Regressions:");
      for (const r of report.regressions) {
        console.log(
          `   ⚠️  ${r.sensor}.${r.metric}: ${r.previous} → ${r.current} (${r.delta > 0 ? "+" : ""}${r.delta}) [${r.severity}]`
        );
      }
    }

    console.log();
  }

  if (!DRY_RUN) {
    write("sensor-report", report, { root: ROOT });
    appendReportHistory(report, { root: ROOT });
    writeMarketingCopy(report, { root: ROOT });
    // #5443: refreshed in the same run as the marketing snapshot copy, so the
    // page's trend panels can never disagree with its point-in-time panels
    // about how current the data is.
    writeHealthTrends(buildHealthTrends({ root: ROOT, now }), { root: ROOT });
    if (!JSON_ONLY) console.log(`   Written to: ${REPORT_PATH}\n`);
  }

  process.exit(report.summary.regressions_detected > 0 ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
