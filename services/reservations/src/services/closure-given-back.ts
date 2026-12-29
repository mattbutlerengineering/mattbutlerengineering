import {
  addDays,
  blockCoversDate,
  expandSectionBlocks,
  localDateTimeOf,
  resolveDayV2,
  stillClosedAfterReopenV2,
} from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  ClosureTargetV2,
  DateException,
} from "@mbe/types";
import { strandReasonV2 } from "./availability-config-checks.js";
import { normalizeConfigV2WithBlocks } from "./availability-config-plan-v2.js";
import type { PrismaClient } from "../generated/prisma/index.js";
import { toDbDate } from "./availability-config-shared.js";
import { outcomeOwnerWhere } from "./closure-outcome-link.js";
import { occupiedTableIdsOf } from "./occupied-tables.js";

/**
 * Dates an edit of a closure gives back (ux.md F6 step 5, #8413). The edit saves the closure under
 * a new id and removes the old one; what the old closure did to a guest on a date the new one no
 * longer closes stays on the removed closure, where no reopen can reach it. So the edit asks about
 * those guests the way a reopen does, and the answer travels with the change: the guests told, and
 * where they sit, so the notice, History and Undo agree on who was told.
 */

type Db = Pick<PrismaClient, "closureOutcome">;

/** The guests an edit's reopen notice goes to, as stored on its audit row. */
export interface GivenBackGuests {
  /** The removed closure the outcomes sit on. */
  ruleId: string;
  outcomeIds: string[];
  /** The earliest date among them, which the notice's urgency is judged from. */
  from: string;
}

/**
 * The stretches of `replaced` that `next` does not close: before `next` starts, and after it ends.
 * Both are bounded or open-ended like the row they were cut from. Neither overlaps the other.
 */
export function givenBackPieces<T extends { startsOn: string; endsOn?: string | null }>(
  replaced: T,
  next: { startsOn: string; endsOn?: string | null }
): T[] {
  const pieces: T[] = [];
  if (replaced.startsOn < next.startsOn) {
    const last = addDays(next.startsOn, -1);
    const endsOn = replaced.endsOn != null && replaced.endsOn < last ? replaced.endsOn : last;
    pieces.push({ ...replaced, endsOn });
  }
  if (next.endsOn != null && (replaced.endsOn == null || replaced.endsOn > next.endsOn)) {
    const first = addDays(next.endsOn, 1);
    pieces.push({
      ...replaced,
      startsOn: replaced.startsOn > first ? replaced.startsOn : first,
    });
  }
  return pieces;
}

/** Whether `next` closes everything `old` did, on the dates they share. */
function closesAsMuch(old: AvailabilityBlock, next: AvailabilityBlock): boolean {
  if (next.targetKind === "venue") return true;
  const hasAll = <T>(all: readonly T[], some: readonly T[]) => some.every((x) => all.includes(x));
  if (old.targetKind === "service" && next.targetKind === "service")
    return old.venueServiceId === next.venueServiceId;
  if (old.targetKind === "section" && next.targetKind === "section")
    return old.sectionId === next.sectionId;
  if (old.targetKind === "channel" && next.targetKind === "channel")
    return hasAll(next.channels, old.channels);
  if (old.targetKind === "table" && next.targetKind === "table")
    return hasAll(next.tableIds, old.tableIds);
  return false;
}

/**
 * Whether guests can come again on every date of `replaced`: a closed day edited into special hours
 * or another schedule, or a block edited to close less than it did.
 */
function opensAgain(replaced: ClosureTargetV2, next: ClosureTargetV2): boolean {
  if (replaced.kind === "exception" && next.kind === "exception")
    return replaced.exception.kind === "closed" && next.exception.kind !== "closed";
  if (replaced.kind === "block" && next.kind === "block")
    return !closesAsMuch(replaced.block, next.block);
  return false;
}

/** Whether `block` still closes a booking that starts at `startTime` on service date `date`. */
function blockClosesBooking(
  block: AvailabilityBlock,
  booking: { date: Date; startTime: Date; endTime: Date },
  timezone: string
): boolean {
  const date = booking.date.toISOString().slice(0, 10);
  if (!blockCoversDate(block, date)) return false;
  if (block.window == null) return true;
  const local = localDateTimeOf(booking.startTime, timezone);
  const days = Math.round((Date.parse(local.date) - Date.parse(date)) / 86_400_000);
  const minute = local.minute + days * 1440;
  // A booking that starts before the hours and runs into them is still closed, as in the impact
  // preview; a tonight stop-window only stops new seatings, so it judges the start alone.
  const stopsSeatingsOnly = block.source === "tonight";
  const length = stopsSeatingsOnly
    ? 1
    : Math.max(1, Math.round((booking.endTime.getTime() - booking.startTime.getTime()) / 60_000));
  return block.window.from < minute + length && minute < block.window.to;
}

type BookingSpan = {
  date: Date;
  startTime: Date;
  endTime: Date;
  tableId: string | null;
  /** Every table the party holds, joined ones included. */
  occupiedTableIds: readonly string[];
};

/**
 * Whether a service or section block still closes this booking's own service or table. Other kinds
 * are not judged per booking here, so they report `true`: the notice errs toward staying quiet.
 */
function blockTargetsBooking(
  block: AvailabilityBlock,
  booking: BookingSpan,
  config: Partial<AvailabilityConfigV2>,
  sectionMembership: ReadonlyMap<string, readonly string[]>,
  timezone: string
): boolean {
  if (block.targetKind === "section")
    return booking.occupiedTableIds.some((id) =>
      sectionMembership.get(block.sectionId)?.includes(id)
    );
  if (block.targetKind !== "service") return true;
  const date = booking.date.toISOString().slice(0, 10);
  const local = localDateTimeOf(booking.startTime, timezone);
  const days = Math.round((Date.parse(local.date) - Date.parse(date)) / 86_400_000);
  const minute = local.minute + days * 1440;
  // Closures are left out: the question is which service the booking was in, not whether it is open.
  const day = resolveDayV2(
    {
      timezone,
      config: normalizeConfigV2WithBlocks({
        ...(config as AvailabilityConfigV2),
        availabilityBlocks: [],
      }),
    },
    date
  );
  return day.services.some(
    (sv) =>
      sv.venueServiceId === block.venueServiceId && sv.opensAt <= minute && minute < sv.closesAt
  );
}

/** The venue's hours once `next` has taken the place of the exception `replacedId`. */
function hoursAfter(
  config: Partial<AvailabilityConfigV2>,
  replacedId: string,
  next: DateException
): AvailabilityConfigV2 {
  const full = config as AvailabilityConfigV2;
  const kept = full.dateExceptions.filter((e) => e.id !== replacedId && e.id !== next.id);
  return { ...full, dateExceptions: [...kept, next] };
}

/**
 * Whether the edit gives this guest their booking back. One the old hours turned away at its start
 * needs only a start that is served again; one cancelled for staying past close needs a later close.
 */
function servesAgain(
  booking: BookingSpan & { id: string; partySize: number },
  before: AvailabilityConfigV2,
  after: AvailabilityConfigV2,
  place: { timezone: string; sectionMembership: ReadonlyMap<string, readonly string[]> }
): boolean {
  const { id, startTime, partySize, tableId, occupiedTableIds } = booking;
  const snapshotOf = (config: AvailabilityConfigV2) => ({
    ...place,
    config: {
      ...config,
      availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, place.sectionMembership),
    },
  });
  const date = booking.date.toISOString().slice(0, 10);
  const minuteOf = (instant: Date): number => {
    const local = localDateTimeOf(instant, place.timezone);
    return (
      local.minute + Math.round((Date.parse(local.date) - Date.parse(date)) / 86_400_000) * 1440
    );
  };
  const [from, to] = [minuteOf(startTime), minuteOf(booking.endTime)];
  // The services that seat them at their time. The engine lets staff book past the last seating.
  const seating = (config: AvailabilityConfigV2) => {
    const snapshot = snapshotOf(config);
    if (strandReasonV2(snapshot, { id, startTime, partySize, tableId, occupiedTableIds }) !== null)
      return [];
    return resolveDayV2(snapshot, date).services.filter(
      (s) => s.opensAt <= from && from <= s.lastSeatingAt
    );
  };
  const now = seating(after);
  if (now.length === 0) return false;
  return seating(before).length === 0 || now.some((s) => to <= s.closesAt);
}

/**
 * The cancelled guests on the dates `next` gives back whose booking has not started: exactly whom a
 * reopen notice reaches. A stretch another closure still closes in full is left out (#8006).
 */
export async function givenBackGuestsV2(
  db: Db,
  input: {
    venueId: string;
    stored: Pick<AvailabilityConfigV2, "dateExceptions" | "availabilityBlocks"> &
      Partial<AvailabilityConfigV2>;
    /** Section → tables, to place a booking inside or outside a section block (#14293). */
    sectionMembership?: ReadonlyMap<string, readonly string[]>;
    replaced: ClosureTargetV2;
    next: ClosureTargetV2;
    today: string;
    now: Date;
    /** The venue's IANA zone, to place each booking inside or outside a block's hours. */
    timezone: string;
  }
): Promise<GivenBackGuests | null> {
  const { venueId, stored, replaced, next, today, now, timezone } = input;
  const sectionMembership = input.sectionMembership ?? new Map<string, readonly string[]>();
  const repRow = replaced.kind === "exception" ? replaced.exception : replaced.block;
  const nextRow = next.kind === "exception" ? next.exception : next.block;
  const found: { id: string; date: Date }[] = [];
  // A block that still closes the same thing is compared guest by guest: its hours, weekdays and
  // skipped dates can free one booking and not the next (#14280).
  const sameTarget =
    replaced.kind === "block" && next.kind === "block" && closesAsMuch(replaced.block, next.block);
  // A venue-wide block edited to close only one service or section keeps closing the guests in it.
  const narrowedFromVenue =
    replaced.kind === "block" &&
    next.kind === "block" &&
    replaced.block.targetKind === "venue" &&
    (next.block.targetKind === "service" || next.block.targetKind === "section");
  // Special hours or a schedule swap edited into another: whom it serves again depends on the time.
  const newHours =
    replaced.kind === "exception" &&
    next.kind === "exception" &&
    replaced.exception.kind !== "closed" &&
    next.exception.kind !== "closed";
  const pieces =
    opensAgain(replaced, next) || sameTarget || newHours
      ? [repRow]
      : givenBackPieces(repRow, nextRow);
  for (const piece of pieces) {
    const pieceTarget: ClosureTargetV2 =
      replaced.kind === "exception"
        ? { kind: "exception", exception: piece as typeof replaced.exception }
        : { kind: "block", block: piece as typeof replaced.block };
    if (stillClosedAfterReopenV2(stored, pieceTarget, today, sectionMembership).everyDate) continue;
    const outcomes = await db.closureOutcome.findMany({
      where: {
        ...outcomeOwnerWhere(venueId, repRow.id),
        action: "cancel",
        reservation: {
          startTime: { gt: now },
          date: {
            gte: toDbDate(piece.startsOn)!,
            ...(piece.endsOn != null ? { lte: toDbDate(piece.endsOn)! } : {}),
          },
        },
      },
      select: {
        id: true,
        reservation: {
          select: {
            date: true,
            startTime: true,
            endTime: true,
            tableId: true,
            partySize: true,
            combination: { select: { members: { select: { tableId: true } } } },
          },
        },
      },
    });
    const rows = outcomes.map(({ id, reservation }) => ({
      id,
      reservation: { ...reservation, occupiedTableIds: occupiedTableIdsOf(reservation) },
    }));
    const freed =
      next.kind !== "block"
        ? newHours
          ? rows.filter((r) =>
              servesAgain(
                { ...r.reservation, id: r.id },
                stored as AvailabilityConfigV2,
                hoursAfter(stored, repRow.id, next.exception),
                { timezone, sectionMembership }
              )
            )
          : rows
        : sameTarget
          ? rows.filter((r) => !blockClosesBooking(next.block, r.reservation, timezone))
          : narrowedFromVenue
            ? rows.filter(
                (r) =>
                  !(
                    blockClosesBooking(next.block, r.reservation, timezone) &&
                    blockTargetsBooking(
                      next.block,
                      r.reservation,
                      stored,
                      sectionMembership,
                      timezone
                    )
                  )
              )
            : rows;
    found.push(...freed.map((r) => ({ id: r.id, date: r.reservation.date })));
  }
  if (found.length === 0) return null;
  const from = found.reduce((a, b) => (b.date < a ? b.date : a), found[0]!.date);
  return {
    ruleId: repRow.id,
    outcomeIds: found.map((f) => f.id),
    from: from.toISOString().slice(0, 10),
  };
}
