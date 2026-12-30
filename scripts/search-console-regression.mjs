#!/usr/bin/env node

/**
 * Compare the newest complete Search Console week with the week before it.
 * The API's data is delayed, so periods are anchored to the collector's
 * `data_window.end_date`, not today's date or the newest nonzero day.
 */

import { fileURLToPath } from "node:url";
import { read } from "./metrics-store.mjs";

export const WEEK_OVER_WEEK_DROP_THRESHOLD = 0.3;
export const MIN_BASELINE_IMPRESSIONS = 20;
export const MIN_BASELINE_CLICKS = 5;
const DAY_MS = 86_400_000;

/** Counts vary by about their square root, so two weeks this close can differ by chance. */
const couldBeChance = (baseline, current) =>
  baseline - current <= 2 * Math.sqrt(baseline + current);

const dateAtOffset = (date, offset) => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};

const sumWindow = (daily, startDate, endDate) => {
  const byDate = new Map();
  for (const row of daily) {
    if (typeof row?.date !== "string") continue;
    const current = byDate.get(row.date) ?? { clicks: 0, impressions: 0 };
    current.clicks += Number.isFinite(row.clicks) ? row.clicks : 0;
    current.impressions += Number.isFinite(row.impressions) ? row.impressions : 0;
    byDate.set(row.date, current);
  }
  const total = { clicks: 0, impressions: 0 };
  for (
    let day = Date.parse(`${startDate}T00:00:00.000Z`);
    day <= Date.parse(`${endDate}T00:00:00.000Z`);
    day += DAY_MS
  ) {
    const row = byDate.get(new Date(day).toISOString().slice(0, 10));
    if (row) {
      total.clicks += row.clicks;
      total.impressions += row.impressions;
    }
  }
  return total;
};

const insufficient = (reason, row) => ({
  status: "insufficient_data",
  reason,
  site: row?.site ?? null,
  regressions: [],
});

/**
 * @param {object[]} rows Search Console metric rows, newest or oldest first.
 */
export function evaluateSearchConsoleRegression(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return insufficient("no_search_console_rows");
  }
  const row = rows.reduce((latest, candidate) => {
    if (!latest) return candidate;
    return Date.parse(candidate?.collected_at ?? "") > Date.parse(latest?.collected_at ?? "")
      ? candidate
      : latest;
  }, null);
  const start = row?.data_window?.start_date;
  const end = row?.data_window?.end_date;
  if (
    !Array.isArray(row?.daily) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(start ?? "") ||
    !/^\d{4}-\d{2}-\d{2}$/.test(end ?? "")
  ) {
    return insufficient("missing_data_window", row);
  }
  const expectedPreviousStart = dateAtOffset(end, -13);
  if (start > expectedPreviousStart) {
    return insufficient("less_than_two_complete_weeks", row);
  }

  const previousPeriod = { start_date: expectedPreviousStart, end_date: dateAtOffset(end, -7) };
  const currentPeriod = { start_date: dateAtOffset(end, -6), end_date: end };
  const previous = sumWindow(row.daily, previousPeriod.start_date, previousPeriod.end_date);
  const current = sumWindow(row.daily, currentPeriod.start_date, currentPeriod.end_date);
  if (previous.impressions < MIN_BASELINE_IMPRESSIONS) {
    return {
      ...insufficient("baseline_below_minimum_volume", row),
      previous_period: previousPeriod,
      current_period: currentPeriod,
      previous,
      current,
    };
  }

  const regressions = [];
  for (const metric of ["clicks", "impressions"]) {
    const baseline = previous[metric];
    if (metric === "clicks" ? baseline < MIN_BASELINE_CLICKS : baseline <= 0) continue;
    const decline = (baseline - current[metric]) / baseline;
    if (decline >= WEEK_OVER_WEEK_DROP_THRESHOLD && !couldBeChance(baseline, current[metric])) {
      regressions.push({
        metric,
        baseline,
        current: current[metric],
        decline_pct: Math.round(decline * 10_000) / 100,
        threshold_pct: WEEK_OVER_WEEK_DROP_THRESHOLD * 100,
      });
    }
  }
  return {
    status: "evaluated",
    site: row.site ?? null,
    collected_at: row.collected_at,
    previous_period: previousPeriod,
    current_period: currentPeriod,
    previous,
    current,
    regressions,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = process.env.GSC_SERVICE_ACCOUNT_JSON
    ? evaluateSearchConsoleRegression(read("search-console"))
    : { status: "skipped", reason: "GSC_SERVICE_ACCOUNT_JSON not set", regressions: [] };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
