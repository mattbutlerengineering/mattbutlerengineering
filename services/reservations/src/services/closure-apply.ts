import { conflictBufferAtV2, type AvailabilitySnapshotV2 } from "@mbe/availability";
import { MAX_BUFFER_MINUTES, type ClosureAction } from "@mbe/types";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import {
  recordReservationEvent,
  staffActor,
  type ActedVia,
  type ReservationEventActor,
  toEventState,
  type EventState,
} from "./reservation-events.js";
import { tableAdvisoryLockSql } from "./book-slot.js";
import { ReservationTransitionError, transitionReservation } from "./reservation-state-machine.js";
import {
  activeHoldWindow,
  checkTableConflict,
  NOT_BOOKED_STATUSES,
  overlapWindow,
  serviceDayConflictWindow,
} from "./slot-rules.js";
import { expireActiveTimeUpgradeAuthorizations } from "./time-upgrade-authorization.js";

/**
 * The reservation transitions of a closure, applied inside the closure's own
 * transaction (architecture.md § Closure command), so a saved closure implies
 * "no active reservation overlaps it unless the outcome is keep" by
 * construction. No Stripe call is made here: a cancelled booking's deposit
 * stays `held` and its outcome `refund: pending` for the CLOSURE_REFUND job
 * (#7524) to settle through `DepositService`, keyed `closure:<ruleId>:<reservationId>`.
 * No guest notice either (#7523).
 */

type Tx = Pick<
  PrismaClient,
  | "reservation"
  | "reservationEvent"
  | "reservationHold"
  | "reservationTimeUpgradeAuthorization"
  | "$executeRaw"
>;

export interface PlannedTransition {
  reservationId: string;
  action: ClosureAction;
  movedTo: Date | null;
  /** The start the impact was computed from; a booking a staff edit moved since is not ours to touch. */
  expectedStartTime: Date;
}

export type ApplyResult =
  | { kind: "ok" }
  | { kind: "move_conflict"; reservationIds: string[] }
  | { kind: "cannot_cancel"; reservationId: string; detail: string };

const MOVABLE_STATUSES = new Set<string>(["PENDING", "CONFIRMED"]);

interface Existing {
  id: string;
  status: string;
  tableId: string | null;
  combination?: { members: { tableId: string }[] } | null;
  date: Date;
  startTime: Date;
  endTime: Date;
  partySize: number;
}

function occupiedTableIdsOf(row: {
  tableId: string | null;
  combination?: { members: { tableId: string }[] } | null;
}): string[] {
  const ids = new Set<string>();
  if (row.tableId) ids.add(row.tableId);
  for (const member of row.combination?.members ?? []) {
    ids.add(member.tableId);
  }
  return [...ids].sort();
}

function tableConflictWhere(tableIds: readonly string[]) {
  if (tableIds.length === 1) {
    return {
      OR: [
        { tableId: tableIds[0] },
        { combination: { members: { some: { tableId: tableIds[0] } } } },
      ],
    };
  }
  const ids = [...tableIds];
  return {
    OR: [
      { tableId: { in: ids } },
      { combination: { members: { some: { tableId: { in: ids } } } } },
    ],
  };
}

const stateOf = (r: Existing, patch: Partial<Existing> = {}): EventState =>
  toEventState({ ...r, ...patch, tableId: patch.tableId ?? r.tableId ?? "" });

type EventSink = Prisma.ReservationEventCreateManyInput[];

/**
 * A `recordReservationEvent`-compatible stand-in that collects its write into
 * `sink` instead of issuing it, so `applyTransitions` can batch every
 * reservation's event into one `createMany` after the loop rather than one
 * `create` per reservation.
 */
function collectInto(sink: EventSink) {
  return {
    reservationEvent: {
      create({ data }: { data: Prisma.ReservationEventCreateManyInput }) {
        sink.push(data);
        return Promise.resolve(data);
      },
    },
  };
}

/** Cancel by the venue: the status CAS plus the event, no money moved. */
async function cancelInTx(
  tx: Tx,
  venueId: string,
  actor: ReservationEventActor,
  r: Existing,
  expectedStartTime: Date,
  events: EventSink
): Promise<ApplyResult> {
  try {
    transitionReservation(r.status as never, "CANCELLED");
  } catch (error) {
    if (error instanceof ReservationTransitionError) {
      return { kind: "cannot_cancel", reservationId: r.id, detail: error.message };
    }
    throw error;
  }
  const { count } = await tx.reservation.updateMany({
    where: { id: r.id, venueId, status: r.status as never, startTime: expectedStartTime },
    data: {
      status: "CANCELLED",
      cancellationReason: "venue_closure",
      cancellationNote: "Cancelled by the venue: closure",
    },
  });
  if (count === 0) {
    return { kind: "cannot_cancel", reservationId: r.id, detail: "Reservation changed meanwhile" };
  }
  await expireActiveTimeUpgradeAuthorizations(tx, {
    venueId,
    reservationId: r.id,
    reason: "cancelled",
  });
  await recordReservationEvent(collectInto(events) as never, {
    reservationId: r.id,
    venueId,
    kind: "cancelled",
    actor,
    from: stateOf(r),
    to: stateOf(r, { status: "CANCELLED" }),
  });
  return { kind: "ok" };
}

/**
 * Whether the move's target window is taken on the table. Takes bookSlot's
 * per-table advisory lock first, so a concurrent booking cannot slip in
 * between this check and the write. Without buffers, keep the SQL overlap checks.
 * With buffers, load the nearby occupants and run the same predicate as the preview.
 */
async function targetTaken(
  tx: Tx,
  venueId: string,
  r: Existing,
  lockTableIds: readonly string[],
  startTime: Date,
  endTime: Date,
  snapshot: AvailabilitySnapshotV2,
  now: Date
): Promise<boolean> {
  for (const lockId of lockTableIds) {
    await tx.$executeRaw(tableAdvisoryLockSql(lockId));
  }
  const conflictWhere = tableConflictWhere(lockTableIds);
  const buffer = conflictBufferAtV2(snapshot, startTime);
  const window = buffer
    ? overlapWindow(
        new Date(startTime.getTime() - MAX_BUFFER_MINUTES * 60_000),
        new Date(endTime.getTime() + buffer.forNew * 60_000)
      )
    : overlapWindow(startTime, endTime);
  const bookingWhere = {
    venueId,
    ...conflictWhere,
    id: { not: r.id },
    status: { notIn: [...NOT_BOOKED_STATUSES] },
    ...window,
  };
  const holdWhere = {
    venueId,
    ...conflictWhere,
    date: serviceDayConflictWindow(r.date),
    expiresAt: activeHoldWindow(now),
    ...window,
  };

  if (buffer) {
    const select = {
      id: true,
      tableId: true,
      combination: { select: { members: { select: { tableId: true } } } },
      startTime: true,
      endTime: true,
      partySize: true,
    } as const;
    const rawReservations = await tx.reservation.findMany({ where: bookingWhere, select });
    const reservations = rawReservations.map((row) => ({
      ...row,
      occupiedTableIds: occupiedTableIdsOf(row),
    }));
    if (
      lockTableIds.some((tableId) =>
        checkTableConflict(tableId, startTime, endTime, reservations, [], now, buffer)
      )
    ) {
      return true;
    }
    const rawHolds = await tx.reservationHold.findMany({
      where: holdWhere,
      select: { ...select, expiresAt: true },
    });
    const holds = rawHolds.map((row) => ({
      ...row,
      occupiedTableIds: occupiedTableIdsOf(row),
    }));
    return lockTableIds.some((tableId) =>
      checkTableConflict(tableId, startTime, endTime, [], holds, now, buffer)
    );
  }

  const clash = await tx.reservation.findFirst({ where: bookingWhere, select: { id: true } });
  if (clash) return true;
  const hold = await tx.reservationHold.findFirst({ where: holdWhere, select: { id: true } });
  return hold !== null;
}

/** Move to the planned start, keeping the length; false when the table is taken then. */
async function moveInTx(
  tx: Tx,
  venueId: string,
  actor: ReservationEventActor,
  r: Existing,
  startTime: Date,
  expectedStartTime: Date,
  events: EventSink,
  snapshot: AvailabilitySnapshotV2,
  now: Date
): Promise<boolean> {
  if (!MOVABLE_STATUSES.has(r.status)) return false;
  const endTime = new Date(startTime.getTime() + (r.endTime.getTime() - r.startTime.getTime()));
  const lockTableIds = occupiedTableIdsOf(r);
  if (
    lockTableIds.length > 0 &&
    (await targetTaken(tx, venueId, r, lockTableIds, startTime, endTime, snapshot, now))
  ) {
    return false;
  }
  const { count } = await tx.reservation.updateMany({
    where: { id: r.id, venueId, status: r.status as never, startTime: expectedStartTime },
    data: { startTime, endTime },
  });
  if (count === 0) return false;
  await expireActiveTimeUpgradeAuthorizations(tx, {
    venueId,
    reservationId: r.id,
    reason: "manual_edit",
  });
  await recordReservationEvent(collectInto(events) as never, {
    reservationId: r.id,
    venueId,
    kind: "moved",
    actor,
    from: stateOf(r),
    to: stateOf(r, { startTime, endTime }),
  });
  return true;
}

/** Cancels first (they free tables), then moves; a move that cannot land refuses the lot. */
export async function applyTransitions(
  tx: Tx,
  venueId: string,
  actorId: string,
  snapshot: AvailabilitySnapshotV2,
  planned: readonly PlannedTransition[],
  via?: ActedVia | null,
  now: Date = new Date()
): Promise<ApplyResult> {
  const actor = staffActor(actorId, via);
  const work = planned.filter((p) => p.action === "cancel" || p.action === "move");
  if (work.length === 0) return { kind: "ok" };
  const rows = await tx.reservation.findMany({
    where: { venueId, id: { in: work.map((p) => p.reservationId) } },
    select: {
      id: true,
      status: true,
      tableId: true,
      combination: { select: { members: { select: { tableId: true } } } },
      date: true,
      startTime: true,
      endTime: true,
      partySize: true,
    },
  });
  const byId = new Map<string, Existing>(rows.map((r) => [r.id, r as Existing]));
  const ordered = [...work].sort(
    (a, b) => Number(a.action === "move") - Number(b.action === "move")
  );
  const conflicts: string[] = [];
  const events: EventSink = [];
  for (const p of ordered) {
    const r = byId.get(p.reservationId);
    if (!r) continue;
    if (p.action === "cancel") {
      const result = await cancelInTx(tx, venueId, actor, r, p.expectedStartTime, events);
      if (result.kind !== "ok") return result;
    } else if (
      !(await moveInTx(
        tx,
        venueId,
        actor,
        r,
        p.movedTo as Date,
        p.expectedStartTime,
        events,
        snapshot,
        now
      ))
    ) {
      conflicts.push(r.id);
    }
  }
  if (conflicts.length > 0) {
    return { kind: "move_conflict", reservationIds: conflicts };
  }
  if (events.length > 0) {
    await tx.reservationEvent.createMany({ data: events });
  }
  return { kind: "ok" };
}
