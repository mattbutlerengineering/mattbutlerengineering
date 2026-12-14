import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { WEEKLY_OVERDUE_TOLERANCE_HOURS } from "../routine-liveness.mjs";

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

/** Pure: a 5-field cron's weekly slot as minutes after Sunday 00:00, in its own clock. */
function weeklySlotMinutes(cron) {
  const [minute, hour, , , dayOfWeek] = cron.trim().split(/\s+/);
  return (Number(dayOfWeek) % 7) * 24 * 60 + Number(hour) * 60 + Number(minute);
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
    const detectorSlot = weeklySlotMinutes(detectorCron());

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
  });
});
