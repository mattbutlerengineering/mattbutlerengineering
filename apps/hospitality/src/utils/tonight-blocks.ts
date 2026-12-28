import { blockCoversDate, expandSectionBlocks, resolveDaySummaryV2 } from "@mbe/availability";
import type { AvailabilityBlock, AvailabilityConfigV2 } from "@mbe/types";

/**
 * Ids of the tables closed at `minute` of service day `serviceDate`, directly or with their
 * section (#14413, #14415). Resolved by the shared engine from the config the app already holds,
 * so it cannot drift from the server's check.
 */
export function closedTableIdsAt(
  config: AvailabilityConfigV2,
  timeZone: string,
  tables: readonly { id: string; sectionId?: string | null }[],
  serviceDate: string,
  minute: number
): ReadonlySet<string> {
  const sections = new Map<string, string[]>();
  for (const { id, sectionId } of tables) {
    if (sectionId) sections.set(sectionId, [...(sections.get(sectionId) ?? []), id]);
  }
  const availabilityBlocks = expandSectionBlocks(config.availabilityBlocks, sections);
  const day = resolveDaySummaryV2(
    { timezone: timeZone, config: { ...config, availabilityBlocks } },
    serviceDate
  );
  return new Set(
    day.closures.flatMap((c) =>
      c.targetKind === "tables" && c.from <= minute && minute < c.to ? (c.tableIds ?? []) : []
    )
  );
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
