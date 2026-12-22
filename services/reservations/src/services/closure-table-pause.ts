import { prisma } from "./database.js";

/**
 * True when `ruleId` is a live record of `venueId` stored as a plain table
 * pause: a non-windowed, non-repeating `AvailabilityBlock(targetKind: "table")`
 * with at least one table join row (ADR-041). A write-scoped personal access
 * token may reopen only such a block (#9778).
 *
 * Read through the venue-scoped client, so the caller must be inside the
 * venue's context (`venueScoped`).
 */
export async function isTablePause(venueId: string, ruleId: string): Promise<boolean> {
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
