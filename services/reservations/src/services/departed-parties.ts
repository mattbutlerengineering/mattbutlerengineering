import type { Prisma } from "../generated/prisma/index.js";
import { tableTakenUntil, type ReservationSlim } from "./slot-rules.js";

const MS_PER_MINUTE = 60_000;
/**
 * How long before its time a party may have left. Further ahead, a cleared table more likely means
 * the wrong booking was seated, and must not give away a table held for later.
 */
const LEFT_AHEAD_MS = 90 * MS_PER_MINUTE;
/** How far back the history is read: well past the longest sitting. */
const HISTORY_MS = 24 * 60 * MS_PER_MINUTE;

type DeparturesClient = Pick<Prisma.TransactionClient, "table" | "tableEvent">;

export interface SittingBooking {
  id?: string;
  tableId: string;
  startTime: Date;
  endTime: Date;
  /** Every table of a joined booking; empty or absent for one table. */
  occupiedTableIds?: readonly string[];
}

export interface Departure {
  /** The booking's tables the party still holds. */
  kept: string[];
  /** The tables it has left. */
  left: string[];
  /** When the last of the left tables was cleared. */
  leftAt: Date;
}

export interface Sitting {
  /** Set once the party has left some or all of its tables. */
  departure?: Departure;
  /** The tables the party is surely sitting at: seated there for this booking, not cleared since. */
  seated: string[];
}

export const mayHaveLeft = (booking: Pick<SittingBooking, "startTime">, now: Date): boolean =>
  booking.startTime.getTime() <= now.getTime() + LEFT_AHEAD_MS;

/**
 * What the table history says of bookings. A booking keeps its planned times when guests come or
 * leave early, so this reads instead whether the party was seated at the table for this booking and
 * whether the table is still in use. Seating the party again, as after a clear by mistake, takes a
 * departure back, but only until its booking is completed a few minutes later. One past
 * its end has left only if a clear says so (#14828, #14683). Bookings the history says nothing
 * about are left out.
 */
export async function sittingsOf<T extends SittingBooking>(
  db: DeparturesClient,
  venueId: string,
  now: Date,
  bookings: readonly T[],
  known?: readonly { id: string; status: string }[]
): Promise<Map<T, Sitting>> {
  const underway = bookings.filter(
    (b) =>
      b.endTime.getTime() > now.getTime() - HISTORY_MS &&
      b.startTime.getTime() <= now.getTime() + HISTORY_MS
  );
  if (underway.length === 0) return new Map();

  const tableIds = [...new Set(underway.flatMap(tablesOf))];
  const ids = underway.flatMap((b) => (b.id ? [b.id] : []));
  const [tables, events] = await Promise.all([
    known ??
      db.table.findMany({
        where: { venueId, id: { in: tableIds } },
        select: { id: true, status: true },
      }),
    db.tableEvent.findMany({
      where: {
        venueId,
        tableId: { in: tableIds },
        OR: [{ toStatus: "OCCUPIED", reservationId: { in: ids } }, { toStatus: "DIRTY" }],
        createdAt: { gte: new Date(now.getTime() - HISTORY_MS) },
      },
      orderBy: { createdAt: "asc" },
      select: { tableId: true, reservationId: true, toStatus: true, createdAt: true },
    }),
  ]);
  const inUse = new Set(tables.filter((t) => t.status === "OCCUPIED").map((t) => t.id));

  /** When the booking's party left the table (null if it has not) and whether it surely sits there. */
  const readTable = (booking: T, tableId: string): { at: Date | null; isSeated: boolean } => {
    const here = events.filter((e) => e.tableId === tableId);
    // Only a sitting recorded for this booking counts: other guests may use a late party's table.
    const sat = here
      .filter((e) => e.toStatus === "OCCUPIED" && e.reservationId === booking.id)
      .at(-1);
    if (!sat) return { at: null, isSeated: false };
    const cleared = here.find((e) => e.toStatus === "DIRTY" && e.createdAt >= sat.createdAt);
    if (inUse.has(tableId)) return { at: null, isSeated: !cleared };
    if (!mayHaveLeft(booking, now)) return { at: null, isSeated: false };
    // Past its end only a recorded clear says that the party left.
    if (booking.endTime <= now) return { at: cleared?.createdAt ?? null, isSeated: false };
    return { at: cleared?.createdAt ?? now, isSeated: false };
  };

  return new Map(
    underway.flatMap((booking) => {
      const times = tablesOf(booking).map((id) => ({ id, ...readTable(booking, id) }));
      const left = times.flatMap(({ id, at }) => (at ? [{ id, at }] : []));
      const seated = times.filter(({ isSeated }) => isSeated).map(({ id }) => id);
      if (left.length === 0) return seated.length > 0 ? [[booking, { seated }] as const] : [];
      const departure: Departure = {
        kept: times.filter(({ at }) => at === null).map(({ id }) => id),
        left: left.map(({ id }) => id),
        leftAt: new Date(Math.max(...left.map(({ at }) => at.getTime()))),
      };
      return [[booking, { departure, seated }] as const];
    })
  );
}

/** The bookings under way whose party sat down and has left some or all of its tables (#14357). */
export async function departuresOf<T extends SittingBooking>(
  db: DeparturesClient,
  venueId: string,
  now: Date,
  bookings: readonly T[],
  known?: readonly { id: string; status: string }[]
): Promise<Map<T, Departure>> {
  const started = bookings.filter((b) => b.endTime > now && mayHaveLeft(b, now));
  const sittings = await sittingsOf(db, venueId, now, started, known);
  return new Map(
    [...sittings].flatMap(([booking, { departure }]) =>
      departure ? [[booking, departure] as const] : []
    )
  );
}

const tablesOf = (booking: SittingBooking): readonly string[] =>
  booking.occupiedTableIds?.length ? booking.occupiedTableIds : [booking.tableId];

type ConflictRow = Prisma.ReservationGetPayload<{
  select: {
    id: true;
    tableId: true;
    startTime: true;
    endTime: true;
    status: true;
    updatedAt: true;
    partySize: true;
    combination: { select: { members: { select: { tableId: true } } } };
  };
}>;

/**
 * Bookings as the conflict rules read them: each takes its tables until it ends, or until its party
 * left them. One whose party has gone altogether still counts its covers, up to when it left.
 */
export async function loadTaken(
  db: DeparturesClient,
  venueId: string,
  now: Date,
  rows: readonly ConflictRow[]
): Promise<ReservationSlim[]> {
  const bookings = rows.map((r) => {
    const memberIds = r.combination?.members.map((m) => m.tableId);
    return {
      id: r.id,
      tableId: r.tableId,
      startTime: r.startTime,
      endTime: tableTakenUntil(r),
      partySize: r.partySize,
      ...(memberIds && memberIds.length > 0 ? { occupiedTableIds: memberIds } : {}),
    };
  });
  const departures = await departuresOf(db, venueId, now, bookings);
  return bookings.map((booking) => {
    const departure = departures.get(booking);
    if (!departure) return booking;
    const { kept, leftAt } = departure;
    return kept[0]
      ? { ...booking, tableId: kept[0], occupiedTableIds: kept }
      : { ...booking, endTime: leftAt };
  });
}
