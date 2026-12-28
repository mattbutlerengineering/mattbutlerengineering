import { addDays } from "@mbe/availability";
import type { AvailabilityBlock, DateException } from "@mbe/types";
import type { PrismaClient } from "../generated/prisma/index.js";
import { toDbDate } from "./availability-config-shared.js";
import { rekey, type CarriedOutcomes } from "./closure-carry-outcomes.js";
import { outcomeOwnerWhere, type ClosureOwnerKind } from "./closure-outcome-link.js";

/**
 * Reopening one date of a range closure (#7984). The range is removed, as a reopen removes any
 * rule, and the dates either side of the reopened one are saved as new rows beside it. What the
 * range did to its guests follows their date: each guest's outcome moves to the part that covers
 * their booking, and the reopened date's outcomes stay on the removed range, so a reopen notice
 * for that id reaches exactly the guests on the reopened date and no one else.
 */

export type RangePartsV2<T> = { kind: "parts"; parts: T[] } | { kind: "invalid"; message: string };

/** Splits a bounded `DateException` (`closed` or `different_hours`) around `date`. */
export function rangeAroundException(
  exc: DateException,
  date: string,
  newId: () => string
): RangePartsV2<DateException> {
  if (exc.endsOn == null)
    return { kind: "invalid", message: "An open-ended exception has no last date to split at." };
  if (addDays(date, 0) !== date)
    return { kind: "invalid", message: "That date is not on the calendar." };
  if (date < exc.startsOn || date > exc.endsOn) {
    return { kind: "invalid", message: "That date is not one of the closure's dates." };
  }
  const parts: DateException[] = [];
  if (date > exc.startsOn) {
    parts.push({ ...exc, id: newId(), endsOn: addDays(date, -1) });
  }
  if (date < exc.endsOn) {
    parts.push({ ...exc, id: newId(), startsOn: addDays(date, 1) });
  }
  return { kind: "parts", parts };
}

/** Splits a bounded, non-repeating `AvailabilityBlock` around `date`. */
export function rangeAroundBlock(
  blk: AvailabilityBlock,
  date: string,
  newId: () => string
): RangePartsV2<AvailabilityBlock> {
  if (blk.repeatWeekdays.length > 0) {
    return { kind: "invalid", message: "A repeating closure skips a date instead." };
  }
  if (blk.endsOn == null) {
    return { kind: "invalid", message: "An open-ended closure has no last date to split at." };
  }
  if (addDays(date, 0) !== date) {
    return { kind: "invalid", message: "That date is not on the calendar." };
  }
  if (date < blk.startsOn || date > blk.endsOn) {
    return { kind: "invalid", message: "That date is not one of the closure's dates." };
  }
  const parts: AvailabilityBlock[] = [];
  if (date > blk.startsOn) {
    const end = addDays(date, -1);
    parts.push({
      ...blk,
      id: newId(),
      endsOn: end,
      excludedDates: blk.excludedDates.filter((d) => d >= blk.startsOn && d <= end),
    });
  }
  if (date < blk.endsOn) {
    const start = addDays(date, 1);
    parts.push({
      ...blk,
      id: newId(),
      startsOn: start,
      excludedDates: blk.excludedDates.filter((d) => d >= start && d <= blk.endsOn!),
    });
  }
  return { kind: "parts", parts };
}

type Db = Pick<PrismaClient, "closureOutcome" | "$executeRaw">;

export interface DateRangePart {
  id: string;
  startsOn: string;
  endsOn?: string | null;
}

/**
 * Moves the outcomes of `from` onto the part that covers each booking's service date. Returns what
 * moved (for Undo to return), or `null` when nothing did. `staying` outcomes keep their closure: a
 * reopen notice about to go out reads them there.
 */
export async function carryByDate(
  tx: Db,
  venueId: string,
  from: string,
  parts: readonly DateRangePart[],
  deciding: readonly string[] = [],
  kinds: { fromKind: ClosureOwnerKind; toKind?: ClosureOwnerKind },
  staying: readonly string[] = []
): Promise<CarriedOutcomes | null> {
  const fromKind = kinds.fromKind;
  const toKind = kinds.toKind ?? fromKind;
  const moved: string[] = [];
  for (const part of parts) {
    const rows = await tx.closureOutcome.findMany({
      where: {
        ...outcomeOwnerWhere(venueId, from),
        ...(deciding.length > 0 ? { reservationId: { notIn: [...deciding] } } : {}),
        reservation: {
          date: {
            gte: toDbDate(part.startsOn)!,
            ...(part.endsOn != null ? { lte: toDbDate(part.endsOn)! } : {}),
          },
        },
      },
      select: { id: true },
    });
    const ids = rows.map((r) => r.id).filter((id) => !staying.includes(id));
    if (ids.length > 0) await rekey(tx, ids, part.id, toKind);
    moved.push(...ids);
  }
  return moved.length > 0 ? { from, fromKind, outcomeIds: moved } : null;
}
