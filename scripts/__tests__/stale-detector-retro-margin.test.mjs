import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { WEEKLY_OVERDUE_TOLERANCE_HOURS } from "../routine-liveness.mjs";
import { DEFAULT_TOLERANCE_DAYS } from "../stale-human-blocked-latest.mjs";

/**
 * `mbe-weekly-retro`'s Pass 2 reads the batch that
 * `stale-human-blocked.yml` wrote, so the detector must land far enough
 * ahead of the retro to survive GitHub's scheduler drift (5-7 h under load;
 * `WEEKLY_OVERDUE_TOLERANCE_HOURS` is this repo's allowance for it).
 *
 * On 2026-12-13 the detector's Sunday 15:23 UTC slot never fired before the
 * retro's Monday 00:00 UTC slot, so the retro ran Pass 2 against a batch from
 * 2026-11-15 and reported every human-blocked issue as age `unknown`. The two
 * crons were 8.6 h apart — inside the drift this repo already documents.
 */

const repoRoot = join(import.meta.dirname, "..", "..");
const MINUTES_PER_WEEK = 7 * 24 * 60;

/**
 * The margin also has a ceiling, derived rather than chosen.
 *
 * `classifyLatestBatch` accepts a batch up to
 * `DETECTOR_PERIOD_DAYS + DEFAULT_TOLERANCE_DAYS` (9 d) old. GitHub drops
 * scheduled runs, so the retro must still read a usable batch when one weekly
 * run is lost — which leaves the newest batch `margin + DETECTOR_PERIOD_DAYS`
 * old. Usability therefore caps the margin at `DEFAULT_TOLERANCE_DAYS`: at
 * Saturday's 31.6 h a dropped run yields an 8.3-day batch (usable), while
 * Friday's 55.6 h yields 9.3 days (not usable).
 *
 * The same ceiling catches a detector placed *after* the retro, which the
 * modular wrap below would otherwise read as nearly a full week of margin.
 */
const MAX_MARGIN_HOURS = DEFAULT_TOLERANCE_DAYS * 24;

/** Pure: one numeric cron field, or a clear error naming the field this test cannot read. */
function cronField(value, max, label, cron) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > max) {
    throw new Error(
      `cron "${cron}" has a ${label} field this test cannot read: "${value}". ` +
        `Teach weeklySlotMinutes the new schedule shape rather than deleting this test.`
    );
  }
  return parsed;
}

/**
 * Pure: true only when day-of-month, month AND day-of-week are all `*`, i.e. the
 * cron really does fire every day. Checking day-of-week alone would wave through
 * `23 15 1 * *` (monthly) and `23 15 * 1 *` (January only), each of which
 * reproduces the very staleness this test pins.
 */
function isDailyCron(cron) {
  const [, , dayOfMonth, month, dayOfWeek] = cron.trim().split(/\s+/);
  return dayOfMonth === "*" && month === "*" && dayOfWeek === "*";
}

/** Pure: a 5-field cron's weekly slot as minutes after Sunday 00:00, in its own clock. */
function weeklySlotMinutes(cron) {
  const [minute, hour, , , dayOfWeek] = cron.trim().split(/\s+/);
  return (
    (cronField(dayOfWeek, 7, "day-of-week", cron) % 7) * 24 * 60 +
    cronField(hour, 23, "hour", cron) * 60 +
    cronField(minute, 59, "minute", cron)
  );
}

/** Pure: forward distance in minutes from `fromSlot` to `toSlot` within one week. */
function forwardMarginMinutes(fromSlot, toSlot) {
  return (toSlot - fromSlot + MINUTES_PER_WEEK) % MINUTES_PER_WEEK;
}

function detectorCron() {
  const source = readFileSync(
    join(repoRoot, ".github", "workflows", "stale-human-blocked.yml"),
    "utf8"
  );
  const match = source.match(/^\s*-\s*cron:\s*"([^"]+)"/m);
  if (!match) throw new Error("stale-human-blocked.yml has no schedule cron");
  return match[1];
}

/** The retro's stored cron, read from its catalog row in docs/scheduled-tasks.md. */
function retroCron() {
  const doc = readFileSync(join(repoRoot, "docs", "scheduled-tasks.md"), "utf8");
  const row = doc
    .split("\n")
    .find((line) => line.includes("`mbe-weekly-retro`") && line.includes("|"));
  if (!row) throw new Error("docs/scheduled-tasks.md has no mbe-weekly-retro catalog row");
  const match = row.match(/`CRON_TZ=America\/Los_Angeles ([^`]+)`/);
  if (!match) throw new Error("mbe-weekly-retro's catalog row has no CRON_TZ cron");
  return match[1];
}

describe("stale-human-blocked runs far enough ahead of mbe-weekly-retro", () => {
  it("clears the scheduler-drift allowance the retro's Pass 2 depends on", () => {
    const detector = detectorCron();

    // A detector that genuinely runs every day is always fresh for the retro
    // whatever hour it fires, so the weekly-slot arithmetic does not apply.
    // Any other shape — weekly, monthly, month-restricted — falls through and
    // is either measured below or rejected by `cronField`.
    if (isDailyCron(detector)) return;

    // `*` day-of-week that is not daily means day-of-month or month restricts
    // the schedule — a monthly or seasonal detector. Say so, rather than let
    // `cronField` blame the day-of-week field it was handed.
    if (detector.trim().split(/\s+/)[4] === "*") {
      throw new Error(
        `cron "${detector}" fires every day-of-week but is restricted by its day-of-month or month field, so it runs less often than weekly. Pass 2 cannot read a usable batch from such a schedule.`
      );
    }

    const detectorSlot = weeklySlotMinutes(detector);

    // America/Los_Angeles is UTC-7 (PDT) or UTC-8 (PST). The retro's earliest
    // possible UTC slot is the PDT one, so measure the margin against that.
    const retroLocalSlot = weeklySlotMinutes(retroCron());
    const earliestRetroUtcSlot = (retroLocalSlot + 7 * 60) % MINUTES_PER_WEEK;

    const marginHours = forwardMarginMinutes(detectorSlot, earliestRetroUtcSlot) / 60;

    expect(
      marginHours,
      `stale-human-blocked.yml fires only ${marginHours.toFixed(
        1
      )} h before mbe-weekly-retro's earliest UTC slot; GitHub starts scheduled runs 5-7 h late, so Pass 2 reads a stale batch. Move the detector's cron earlier.`
    ).toBeGreaterThan(WEEKLY_OVERDUE_TOLERANCE_HOURS);

    expect(
      marginHours,
      `stale-human-blocked.yml fires ${marginHours.toFixed(
        1
      )} h before mbe-weekly-retro's earliest UTC slot, over the ${MAX_MARGIN_HOURS} h ceiling — either it has leapfrogged past the retro (the modular wrap reads that as almost a week of margin), or it is early enough that one dropped weekly run leaves Pass 2 with a batch past the ${
        7 + DEFAULT_TOLERANCE_DAYS
      }-day usability bound. Move the detector nearer the retro, on the day before it.`
    ).toBeLessThan(MAX_MARGIN_HOURS);
  });
});
