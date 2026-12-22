import {
  blockCoversDate,
  blockOverlapWindow,
  firstSharedBlockDate,
  sharedBlockTarget,
} from "@mbe/availability";
import type { AvailabilityBlock, DateException } from "@mbe/types";

/** Toggles a single service date in a repeating/range block's inline `excludedDates`. */
export function toggleExcludedDate(block: AvailabilityBlock, date: string): AvailabilityBlock {
  const current = block.excludedDates ?? [];
  const next = current.includes(date)
    ? current.filter((d) => d !== date)
    : [...current, date].sort();
  return { ...block, excludedDates: next };
}

/** Counts live active tables currently assigned to `sectionId`. */
export function countSectionTables(
  tables: readonly { readonly sectionId?: string | null; readonly isActive: boolean }[],
  sectionId: string
): number {
  return tables.filter((t) => t.isActive && t.sectionId === sectionId).length;
}

/** Returns the first live same-target block whose dates and time window overlap `candidate`. */
export function findConflictingBlock(
  existing: readonly AvailabilityBlock[],
  candidate: AvailabilityBlock
): AvailabilityBlock | null {
  const joinMap = new Map<string, readonly string[]>();
  for (const b of [...existing, candidate]) {
    if (b.targetKind === "table") joinMap.set(b.id, b.tableIds);
  }
  for (const block of existing) {
    if (block.deletedAt || block.id === candidate.id) continue;
    if (!sharedBlockTarget(block, candidate, joinMap)) continue;
    if (!blockOverlapWindow(block, candidate)) continue;
    if (firstSharedBlockDate(block, candidate)) return block;
  }
  return null;
}

/** Channel blocks do not affect existing reservations, so they skip Step 2. */
export function blocksAffectingReservations(block: AvailabilityBlock): boolean {
  return block.targetKind !== "channel";
}

/** Finds an active online-only, non-repeating whole-day pause block on `today`. */
export function findActiveOnlinePauseBlock(
  blocks: readonly AvailabilityBlock[],
  today: string
): AvailabilityBlock | null {
  return (
    blocks.find(
      (b) =>
        !b.deletedAt &&
        b.targetKind === "channel" &&
        b.channels.length === 1 &&
        b.channels[0] === "online" &&
        (b.window === null || b.window === undefined) &&
        (b.source === "pause" || (!b.endsOn && b.repeatWeekdays.length === 0)) &&
        blockCoversDate(b, today)
    ) ?? null
  );
}

/**
 * True when a broader `DateException(kind = closed)` or whole-day `venue` block already covers
 * `candidate`'s starting date — drives the non-blocking `AlreadyClosedNotice`.
 */
export function hasBroaderClosure(
  exceptions: readonly DateException[],
  blocks: readonly AvailabilityBlock[],
  candidate: AvailabilityBlock
): boolean {
  if (candidate.targetKind === "venue") return false;
  const coveredByException = exceptions.some(
    (ex) =>
      !ex.deletedAt &&
      ex.kind === "closed" &&
      ex.startsOn <= candidate.startsOn &&
      ex.endsOn >= candidate.startsOn
  );
  if (coveredByException) return true;
  return blocks.some(
    (b) =>
      !b.deletedAt &&
      b.id !== candidate.id &&
      b.targetKind === "venue" &&
      (b.window === null || b.window === undefined) &&
      blockCoversDate(b, candidate.startsOn)
  );
}
