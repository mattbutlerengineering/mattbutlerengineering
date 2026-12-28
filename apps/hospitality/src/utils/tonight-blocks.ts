import { MINUTES_PER_DAY, addDays, blockCoversDate, plannedDayV2 } from "@mbe/availability";
import type { AvailabilityBlock, AvailabilityConfigV2, AvailabilityDaySummary } from "@mbe/types";

/**
 * The minute of `serviceDate` that a staff form's date and `HH:MM` time fall at, or `null` when
 * the booking belongs to another service day (or to none). Mirrors the engine's
 * `owningServiceDayV2`: the booking's own calendar date owns it when that day's planned services
 * are open then; otherwise the day before does, while its past-midnight service still runs
 * (12:30 AM Friday is minute 1470 of Thursday's service day). Closures and Tonight changes are
 * stripped first, so a block never changes which day owns the booking.
 */
export function bookingMinuteOnServiceDay(
  config: AvailabilityConfigV2,
  timeZone: string,
  serviceDate: string,
  date: string,
  time: string
): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match || !date) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  const isOpen = (day: string, at: number): boolean =>
    plannedDayV2({ timezone: timeZone, config }, day).services.some(
      (s) => s.opensAt <= at && at < s.closesAt
    );
  const owner =
    [
      { day: date, at: minute },
      { day: addDays(date, -1), at: minute + MINUTES_PER_DAY },
    ].find((c) => isOpen(c.day, c.at)) ?? null;
  return owner && owner.day === serviceDate ? owner.at : null;
}

/**
 * Ids of tables a Tonight table block holds for `serviceDate` at `startMinute` of that
 * service day. Same test as the engine: `from <= start < to`. Read from the config the client
 * already has, so the staff form never fans a check out per table.
 */
export function blockedTableIds(
  blocks: readonly AvailabilityBlock[],
  serviceDate: string,
  startMinute: number | null
): ReadonlySet<string> {
  const blocked = new Set<string>();
  if (startMinute === null) return blocked;
  for (const block of blocks) {
    if (
      block.deletedAt != null ||
      block.source !== "tonight" ||
      block.targetKind !== "table" ||
      block.startsOn !== serviceDate
    ) {
      continue;
    }
    const from = block.window?.from ?? 0;
    const to = block.window?.to ?? MINUTES_PER_DAY * 2;
    if (from <= startMinute && startMinute < to) {
      for (const id of block.tableIds) blocked.add(id);
    }
  }
  return blocked;
}

/**
 * Ids of the tables paused at `minute` of the service day whose `closures` these are, directly or
 * with their section (#14413). For what the app suggests to a host; they may still seat there.
 */
export function pausedTableIdsAt(
  closures: AvailabilityDaySummary["closures"],
  blocks: readonly AvailabilityBlock[],
  tables: readonly { id: string; sectionId?: string | null }[],
  minute: number
): ReadonlySet<string> {
  const paused = new Set<string>();
  for (const { targetKind, from, to, ruleId, sectionId } of closures) {
    if (targetKind !== "tables" || minute < from || minute >= to) continue;
    const block = blocks.find(({ id }) => id === ruleId);
    if (block?.targetKind === "table") for (const id of block.tableIds) paused.add(id);
    if (sectionId === undefined) continue;
    for (const table of tables) if (table.sectionId === sectionId) paused.add(table.id);
  }
  return paused;
}

/**
 * The whole-day waitlist block in force on `serviceDate`.
 * Only a whole-day channel block naming the waitlist counts.
 */
export function waitlistClosingRule(
  blocks: readonly AvailabilityBlock[],
  serviceDate: string
): AvailabilityBlock | null {
  return (
    blocks.find(
      (block) =>
        block.deletedAt == null &&
        block.targetKind === "channel" &&
        (block.window === null || block.window === undefined) &&
        block.channels.includes("waitlist") &&
        blockCoversDate(block, serviceDate)
    ) ?? null
  );
}

/**
 * Whether Reopen may delete this block: it blocks only the waitlist and only the one date.
 * Reopening deletes the whole block, so a multi-channel, ranged, open-ended or repeating block
 * goes to the Blocks page instead.
 */
export function isTonightOnlyWaitlistClosure(block: AvailabilityBlock): boolean {
  return (
    block.targetKind === "channel" &&
    block.channels.length === 1 &&
    block.channels[0] === "waitlist" &&
    (block.repeatWeekdays?.length ?? 0) === 0 &&
    block.endsOn === block.startsOn
  );
}
