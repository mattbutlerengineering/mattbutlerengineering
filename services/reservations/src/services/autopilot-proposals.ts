import type { AutopilotMove, AutopilotProposals } from "@mbe/types";
import { departuresOf } from "./departed-parties.js";
import { buildLiveSnapshot } from "../autopilot/live-snapshot.js";
import { proposeMoves, type Proposal } from "../autopilot/proposal-engine.js";
import { bookableTableWhere } from "./bookable-tables.js";
import { currentServiceDay, serviceDayStart } from "./current-service-day.js";
import { prisma } from "./database.js";
import { pausedTableIds } from "./paused-tables.js";
import { LINE_ORDER } from "./waitlist.js";

/**
 * Read-only: the moves the rule-based engine (#9491) would suggest for a service date, shaped
 * for the host's Autopilot panel (#9492). Nothing here applies a move.
 *
 * "Arrived" parties come from the guest's own night-of signal, already stored as a
 * `guest_signal` reservation event; there is no separate arrival store.
 */

/** How long a waitlist-offer ghost block is drawn, from now. */
const OFFER_BLOCK_MINUTES = 90;
const MS_PER_MINUTE = 60_000;

export interface GetProposalsParams {
  venueId: string;
  /** Venue-local service date, YYYY-MM-DD. Omit for the venue's current service date (ADR-029). */
  date?: string;
  now?: Date;
}

async function arrivedReservationIds(venueId: string, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const events = await prisma.reservationEvent.findMany({
    where: { venueId, kind: "guest_signal", reservationId: { in: [...ids] } },
    select: { reservationId: true, toState: true },
  });
  return events
    .filter((e) => (e.toState as { signal?: string } | null)?.signal === "arrived")
    .map((e) => e.reservationId);
}

async function getProposals(params: GetProposalsParams): Promise<AutopilotProposals> {
  const { venueId, now = new Date() } = params;
  const date = params.date ?? (await currentServiceDay(venueId, now));
  const listBegan = await serviceDayStart(venueId, now);
  const [tables, reservations, waitlist, paused, joins] = await Promise.all([
    prisma.table.findMany({
      where: bookableTableWhere(venueId),
      select: {
        id: true,
        name: true,
        capacity: true,
        minCovers: true,
        maxCovers: true,
        isActive: true,
        status: true,
      },
    }),
    prisma.reservation.findMany({
      where: { venueId, date: new Date(`${date}T00:00:00.000Z`) },
      select: {
        id: true,
        status: true,
        tableId: true,
        partySize: true,
        startTime: true,
        endTime: true,
        guestName: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
    }),
    prisma.waitlistEntry.findMany({
      where: {
        venueId,
        status: { in: ["waiting", "notified"] },
        createdAt: { gte: listBegan },
      },
      orderBy: LINE_ORDER,
      select: { id: true, status: true, partySize: true, guestName: true, createdAt: true },
    }),
    pausedTableIds(venueId, now),
    prisma.tableCombination.findMany({
      where: { venueId, isActive: true },
      select: { minSeats: true, maxSeats: true, members: { select: { tableId: true } } },
    }),
  ]);

  const arrived = await arrivedReservationIds(
    venueId,
    reservations.map((r) => r.id)
  );
  const live = reservations.map((r) => ({
    ...r,
    ...(r.combination?.members.length
      ? { occupiedTableIds: r.combination.members.map((m) => m.tableId) }
      : {}),
  }));
  const departures = await departuresOf(
    prisma,
    venueId,
    now,
    live.filter((r) => r.status === "CONFIRMED"),
    tables
  );
  const snapshot = buildLiveSnapshot({
    now,
    // The engine never proposes an inactive table; one staff paused is the same to it (#14412).
    tables: tables.map((t) => (paused.has(t.id) ? { ...t, isActive: false } : t)),
    reservations: live.map((r) => ({ ...r, hasLeft: departures.get(r)?.kept.length === 0 })),
    waitlist,
    combinations: joins.map(({ minSeats, maxSeats, members }) => ({
      minSeats,
      maxSeats,
      tableIds: members.map(({ tableId }) => tableId),
    })),
    arrivedReservationIds: arrived,
  });

  const tableNames = new Map(tables.map((t) => [t.id, t.name]));
  const bookings = new Map(reservations.map((r) => [r.id, r]));
  const waiting = new Map(waitlist.map((w) => [w.id, w]));
  const moves = proposeMoves(snapshot.state, snapshot.at).flatMap((p) => {
    const move = toMove(p, { tableNames, bookings, waiting, now });
    return move ? [move] : [];
  });
  return { date, venueId, moves };
}

interface BookingRow {
  id: string;
  tableId: string;
  partySize: number;
  startTime: Date;
  endTime: Date;
  guestName: string | null;
}

interface WaitingRow {
  id: string;
  partySize: number;
  guestName: string;
}

interface Lookups {
  tableNames: ReadonlyMap<string, string>;
  bookings: ReadonlyMap<string, BookingRow>;
  waiting: ReadonlyMap<string, WaitingRow>;
  now: Date;
}

function toMove(
  p: Proposal,
  { tableNames, bookings, waiting, now }: Lookups
): AutopilotMove | null {
  if (p.kind === "reseat") {
    const r = bookings.get(p.reservationId);
    if (!r) return null;
    return {
      id: `reseat:${p.reservationId}>${p.toTableId}`,
      kind: "reseat",
      partyLabel: r.guestName,
      reservationId: r.id,
      waitlistEntryId: null,
      partySize: r.partySize,
      fromTableId: r.tableId,
      fromTableName: tableNames.get(r.tableId) ?? r.tableId,
      toTableId: p.toTableId,
      toTableName: tableNames.get(p.toTableId) ?? p.toTableId,
      startTime: r.startTime.toISOString(),
      endTime: r.endTime.toISOString(),
      reason: p.reason,
    };
  }
  const w = waiting.get(p.entryId);
  if (!w) return null;
  return {
    id: `offer:${p.entryId}>${p.tableId}`,
    kind: "waitlist_offer",
    partyLabel: w.guestName,
    reservationId: null,
    waitlistEntryId: w.id,
    partySize: w.partySize,
    fromTableId: null,
    fromTableName: null,
    toTableId: p.tableId,
    toTableName: tableNames.get(p.tableId) ?? p.tableId,
    startTime: now.toISOString(),
    endTime: new Date(now.getTime() + OFFER_BLOCK_MINUTES * MS_PER_MINUTE).toISOString(),
    reason: p.reason,
  };
}

export const autopilotProposalsService = { getProposals };
