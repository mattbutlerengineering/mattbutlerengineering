import { describe, expect, it } from "vitest";
import {
  MIN_BASELINE_CLICKS,
  MIN_BASELINE_IMPRESSIONS,
  WEEK_OVER_WEEK_DROP_THRESHOLD,
  evaluateSearchConsoleRegression,
} from "../search-console-regression.mjs";

const DAILY_END = "2026-12-07";
const COLLECTED_AT = "2026-12-10T22:00:00.000Z";

function dateOffset(day, offset) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function rowForWeeks({
  baselineClicks = 20,
  currentClicks = 14,
  baselineImpressions = 100,
  currentImpressions = 100,
} = {}) {
  const start = dateOffset(DAILY_END, -13);
  const daily = Array.from({ length: 14 }, (_, index) => {
    const isCurrent = index >= 7;
    const days = isCurrent ? 7 : 7;
    return {
      date: dateOffset(start, index),
      clicks: Math.floor((isCurrent ? currentClicks : baselineClicks) / days),
      impressions: Math.floor((isCurrent ? currentImpressions : baselineImpressions) / days),
    };
  });
  return {
    collected_at: COLLECTED_AT,
    site: "sc-domain:mattbutlerengineering.com",
    data_window: { start_date: start, end_date: DAILY_END },
    daily,
  };
}

describe("evaluateSearchConsoleRegression", () => {
  it("compares consecutive seven-day windows and flags material clicks and impression drops", () => {
    const result = evaluateSearchConsoleRegression([
      rowForWeeks({ baselineClicks: 70, currentClicks: 35, currentImpressions: 60 }),
    ]);

    expect(result.status).toBe("evaluated");
    expect(result.previous_period).toEqual({ start_date: "2026-11-24", end_date: "2026-11-30" });
    expect(result.current_period).toEqual({ start_date: "2026-12-01", end_date: "2026-12-07" });
    expect(result.regressions.map((item) => item.metric)).toEqual(["clicks", "impressions"]);
    expect(result.regressions[0].decline_pct).toBe(50);
    expect(WEEK_OVER_WEEK_DROP_THRESHOLD).toBe(0.3);
  });

  it("waits for two full seven-day windows instead of treating missing days as zeros", () => {
    const recent = rowForWeeks();
    recent.data_window.start_date = "2026-12-05";
    recent.daily = recent.daily.slice(-3);

    expect(evaluateSearchConsoleRegression([recent])).toMatchObject({
      status: "insufficient_data",
      reason: "less_than_two_complete_weeks",
      regressions: [],
    });
  });

  it("does not report percentage drops from a low-volume baseline", () => {
    const result = evaluateSearchConsoleRegression([
      rowForWeeks({ baselineImpressions: MIN_BASELINE_IMPRESSIONS - 1, currentImpressions: 0 }),
    ]);

    expect(result).toMatchObject({
      status: "insufficient_data",
      reason: "baseline_below_minimum_volume",
      regressions: [],
    });
  });

  // 22 to 14 is 36% down, and an ordinary week at this volume (#15269).
  it("reports a small site's drop only when it is too large to be chance", () => {
    const weeks = (previous, current) => {
      const row = rowForWeeks({ baselineClicks: 0, currentClicks: 0 });
      row.daily = row.daily.map((day) => ({ ...day, impressions: 0 }));
      row.daily[0].impressions = previous;
      row.daily[7].impressions = current;
      return evaluateSearchConsoleRegression([row]).regressions.map((r) => r.metric);
    };
    expect(weeks(22, 14)).toEqual([]);
    expect(weeks(22, 0)).toEqual(["impressions"]);
    expect(weeks(200, 130)).toEqual(["impressions"]);
  });

  it("does not report a regression when the measured change stays under threshold", () => {
    const result = evaluateSearchConsoleRegression([
      rowForWeeks({ currentClicks: 15, currentImpressions: 80 }),
    ]);

    expect(result.status).toBe("evaluated");
    expect(result.regressions).toEqual([]);
  });

  it("does not report a click regression when baseline clicks are below minimum volume (#12931)", () => {
    const row = rowForWeeks({
      baselineClicks: 0,
      currentClicks: 0,
      baselineImpressions: 28,
      currentImpressions: 28,
    });
    row.daily[0].clicks = MIN_BASELINE_CLICKS - 1;
    const result = evaluateSearchConsoleRegression([row]);

    expect(result.status).toBe("evaluated");
    expect(result.previous.clicks).toBe(MIN_BASELINE_CLICKS - 1);
    expect(result.current.clicks).toBe(0);
    expect(result.regressions).toEqual([]);
  });

  it("skips when there is no data row", () => {
    expect(evaluateSearchConsoleRegression([])).toMatchObject({
      status: "insufficient_data",
      reason: "no_search_console_rows",
      regressions: [],
    });
  });
});
