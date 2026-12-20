import { isV2ReadEnabled } from "./availability-snapshot-shared.js";
import { prisma } from "./database.js";

/**
 * True when `ruleId` is a live record of `venueId` stored as a plain table
 * pause: a non-windowed, non-repeating `AvailabilityBlock(targetKind: "table")`
 * with at least one table join row (ADR-041 Stage 4, #12838). A write-scoped
 * personal access token may reopen only such a block (#9778).
 *
 * When rolled back to V1 (`AVAILABILITY_CONFIG_V2_READ=false`), checks the
 * legacy `date_rules` table instead. Read through the venue-scoped client, so
 * the caller must be inside the venue's context (`venueScoped`).
 */
export async function isTablePause(venueId: string, ruleId: string): Promise<boolean> {
  if (isV2ReadEnabled() && "availabilityBlock" in prisma && prisma.availabilityBlock) {
    const block = await prisma.availabilityBlock.findFirst({
      where: { id: ruleId, venueId, deletedAt: null },
      select: {
        targetKind: true,
        venueServiceId: true,
        channels: true,
        sectionId: true,
        repeatWeekdays: true,
        window: true,
        _count: { select: { tables: true } },
      },
    });
    if (!block) return false;
    return (
      block.targetKind === "table" &&
      block.venueServiceId === null &&
      block.channels.length === 0 &&
      block.sectionId === null &&
      block.repeatWeekdays.length === 0 &&
      block.window === null &&
      block._count.tables > 0
    );
  }

  const rule = await prisma.dateRule.findFirst({
    where: { id: ruleId, venueId, deletedAt: null },
    select: {
      kind: true,
      targetKind: true,
      sectionId: true,
      venueServiceId: true,
      bookingTypes: true,
      repeat: true,
      window: true,
      seriesId: true,
      useScheduleId: true,
      _count: { select: { tables: true } },
    },
  });
  if (!rule) return false;
  return (
    rule.kind === "closure" &&
    rule.targetKind === "tables" &&
    rule.sectionId === null &&
    rule.venueServiceId === null &&
    rule.bookingTypes.length === 0 &&
    rule.repeat === null &&
    rule.window === null &&
    rule.seriesId === null &&
    rule.useScheduleId === null &&
    rule._count.tables > 0
  );
}
