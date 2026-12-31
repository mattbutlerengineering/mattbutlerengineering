import { partyFitsTable, toDateString, type PartyFitTable } from "@mbe/types";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import {
  overlapWindow,
  serviceDayConflictWindow,
  activeHoldWindow,
  TABLE_FREE_STATUSES,
} from "./slot-rules.js";
import { departuresOf } from "./departed-parties.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import type { BookingChannel, SoftLimit } from "@mbe/availability";
import { judgeBooking, type GateRejection } from "./assert-bookable.js";

/**
 * Builds a transaction-scoped advisory lock statement keyed on the table id.
 *
 * Serializes every conflict-checked write for a given table so that concurrent
 * slot writes (a confirm racing a walk-in, two staff bookings, a hold racing a
 * confirm) cannot both pass their conflict checks under read-committed
 * isolation and both commit (write-skew double-booking). `hashtext` maps the
 * table id to an int4 which is cast to bigint for the single-key
 * `pg_advisory_xact_lock` overload.
 *
 * The table id is bound as a parameter (never string-interpolated) to prevent
 * SQL injection. The lock auto-releases when the transaction commits or rolls
 * back.
 */
export function tableAdvisoryLockSql(tableId: string): Prisma.Sql {
  return Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${tableId})::bigint)`;
}

/**
 * Share-locks the venue row for the rest of the transaction, before the gate reads config.
 *
 * A closure or config save compare-and-sets (`UPDATE`) that row, then scans bookings. Sharing it
 * makes an in-flight booking and that save serialise: either the save waits for this commit and
 * its scan sees the booking, or this waits for the save and the gate reads the new config.
 *
 * Lock order is venue row -> venue and date -> table advisory lock, so call it BEFORE both. The
 * closure command CASes the venue row and then, moving a booking, takes the table advisory lock
 * (`closure-apply.ts` `targetTaken`); the same order on both sides cannot form a cycle. Share locks
 * do not conflict with each other, so bookings never block one another here (#7679).
 */
export function venueShareLockSql(venueId: string): Prisma.Sql {
  return Prisma.sql`SELECT 1 FROM venues WHERE id = ${venueId} FOR SHARE`;
}

/**
 * Serialises guest bookings for one venue and date where a pacing cap may apply (#15068), so two
 * guests booking different tables at once cannot both read the covers from before the other's.
 * Takes nothing when no cap is set for the venue, its services or the date.
 *
 * Lock order is venue row -> venue and date -> tables. The two-key form keeps it apart from the
 * one-key table locks. It must be its own statement before the gate reads: under read committed,
 * only a statement that starts after the lock is granted sees what the last holder wrote.
 */
function pacingLockSql(venueId: string, serviceDate: string): Prisma.Sql {
  return Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${venueId}), hashtext(${serviceDate}))
    WHERE EXISTS (
      SELECT 1 FROM venues
      WHERE id = ${venueId} AND settings #> '{pacingRules,0,maxCoversPerSlot}' IS NOT NULL
    ) OR EXISTS (
      SELECT 1 FROM weekly_schedule_services
      WHERE venue_id = ${venueId} AND rules -> 'pacing' IS NOT NULL
    ) OR EXISTS (
      SELECT 1 FROM date_exceptions
      WHERE venue_id = ${venueId} AND deleted_at IS NULL
        AND starts_on <= ${serviceDate}::date AND (ends_on IS NULL OR ends_on >= ${serviceDate}::date)
        AND (pacing_cap IS NOT NULL
          OR jsonb_path_exists(services, '$.services[*].rules.pacing'))
    )`;
}

const TABLE_CHANGED_MESSAGE = "Table has changed and can no longer take this party";

/**
 * Share-locks the table row and reports whether it is still active and takes the
 * party. The insert's foreign key only takes a key-share lock, which a floor plan
 * apply's FOR UPDATE does not wait for; an explicit FOR SHARE does conflict with
 * it, so the two serialise. Apply never takes the venue or advisory locks, so no
 * lock cycle forms.
 */
async function tableStillTakes(
  tx: Prisma.TransactionClient,
  tableId: string,
  partySize: number,
  alreadyThere: boolean
): Promise<boolean> {
  const [table] = await tx.$queryRaw<
    Array<PartyFitTable & { isActive: boolean }>
  >`SELECT capacity, min_covers AS "minCovers", max_covers AS "maxCovers", is_active AS "isActive" FROM "tables" WHERE id = ${tableId} FOR SHARE`;
  return !!table?.isActive && (alreadyThere || partyFitsTable(table, partySize));
}

async function combinationStillTakes(
  tx: Prisma.TransactionClient,
  tableIds: readonly string[],
  partySize: number,
  combinationId?: string | null
): Promise<boolean> {
  const members = await tx.$queryRaw<
    Array<{ id: string; isActive: boolean }>
  >`SELECT id, is_active AS "isActive" FROM "tables" WHERE id IN (${Prisma.join(tableIds)}) FOR SHARE`;
  if (members.length !== tableIds.length || members.some((table) => !table.isActive)) {
    return false;
  }
  if (combinationId) {
    const [combo] = await tx.$queryRaw<
      Array<{ isActive: boolean; minSeats: number; maxSeats: number }>
    >`SELECT is_active AS "isActive", min_seats AS "minSeats", max_seats AS "maxSeats" FROM "table_combinations" WHERE id = ${combinationId} FOR SHARE`;
    if (!combo || !combo.isActive || partySize < combo.minSeats || partySize > combo.maxSeats) {
      return false;
    }
  }
  return true;
}

/** Why a slot could not be written. */
export type SlotConflictCode = "CONFLICT" | "EXPIRED" | "NOT_BOOKABLE";

/** `NOT_BOOKABLE` is the availability gate's refusal and carries its {@link GateRejection}. */
export type SlotConflict =
  | { code: Exclude<SlotConflictCode, "NOT_BOOKABLE">; message: string }
  | { code: "NOT_BOOKABLE"; message: string; rejection: GateRejection };

/**
 * Outcome of a {@link bookSlot} call: the value produced by the caller's write
 * on success, or the structured reason the slot could not be written.
 */
export type SlotWriteResult<T> = { ok: true; value: T } | { ok: false; conflict: SlotConflict };

export interface BookSlotIntent<T> {
  /** Table whose slot is written; keys the advisory lock and conflict re-check. */
  tableId: string;
  /** Constituent table IDs when booking a joinable table combination (#10483). */
  tableIds?: readonly string[];
  /** Joinable table combination ID when booking a combination (#10483). */
  combinationId?: string | null;
  /** Venue the availability gate judges; null/undefined skips the gate. */
  venueId?: string | null;
  /** Date-only used by the in-transaction conflict queries. */
  date: Date;
  /** Slot window — [startTime, endTime). */
  window: { startTime: Date; endTime: Date };
  /** Party size being booked. */
  partySize: number;
  /** The party already holds this table, so its size is not judged again (#14523). */
  alreadyThere?: boolean;
  /** Reservation excluded from the conflict re-check (moving an existing reservation). */
  excludeReservationId?: string;
  /** Hold excluded from the conflict re-check (confirming that hold). */
  excludeHoldId?: string;
  /** Session whose holds are excluded from the re-check (own session's holds during hold-create). */
  excludeSessionId?: string;
  /** Also re-check conflicting holds (not just reservations). */
  checkHoldConflict?: boolean;
  /**
   * Judge the slot against the venue's resolved availability under the lock,
   * reading the committed configuration through this transaction
   * ({@link judgeBooking}). Requires venueId. Walk-ins never set it.
   */
  gate?: {
    channel: BookingChannel;
    override?: { reason: string };
    movingFrom?: Date;
    /** Check the booking window too (hold confirmation); see {@link GateRequest.bookingWindow}. */
    bookingWindow?: { member?: boolean };
    /** Limits the booking already carries an override for; see {@link GateRequest.priorOverride}. */
    priorOverride?: { limits: readonly SoftLimit[] };
    /** Time and table are unchanged: the service buffer does not refuse an old back-to-back pair. */
    ignoreBuffer?: boolean;
    /** Preferred floor-plan section; enforced by Gate 8 (#10485). */
    sectionId?: string | null;
  };
  /**
   * Runs immediately after the lock, before the conflict re-check. Returning a
   * {@link SlotConflict} short-circuits the write (e.g. a hold that expired
   * between lookup and acquiring the lock).
   */
  guard?: (tx: Prisma.TransactionClient) => Promise<SlotConflict | undefined>;
  /**
   * Runs inside the transaction whenever the slot is unbookable (guard,
   * conflict, or gate refusal), before {@link bookSlot} returns — e.g. deleting the
   * hold that could not be confirmed.
   */
  onUnbookable?: (tx: Prisma.TransactionClient, conflict: SlotConflict) => Promise<void>;
  /**
   * Performs the actual mutation once the slot is confirmed bookable.
   * `gated.overrideLimits` lists the soft limits a staff override passed, so
   * the write can store them with the booking.
   */
  write: (tx: Prisma.TransactionClient, gated: { overrideLimits?: SoftLimit[] }) => Promise<T>;
}

/** Whether a booking's party has left every one of `tableIds` it was given. */
async function hasLeft(
  tx: Prisma.TransactionClient,
  booking: {
    id: string;
    venueId: string | null;
    tableId: string;
    startTime: Date;
    endTime: Date;
    combination: { members: { tableId: string }[] } | null;
  },
  tableIds: readonly string[]
): Promise<boolean> {
  if (!booking.venueId) return false;
  const occupiedTableIds = booking.combination?.members.map((m) => m.tableId) ?? [];
  const sitting = { ...booking, occupiedTableIds };
  const departures = await departuresOf(tx, booking.venueId, new Date(), [sitting]);
  const departure = departures.get(sitting);
  return departure !== undefined && !departure.kept.some((id) => tableIds.includes(id));
}

/**
 * The one canonical "write a Reservation (or Hold) into a Table slot" seam.
 *
 * Every slot write in the service routes through here so the double-booking
 * invariant lives in exactly one place and cannot be silently dropped by a
 * call site. Under a per-table advisory lock inside a single transaction it:
 *
 *   1. acquires the advisory locks (serializes writes for this table, and for a guest's
 *      booking under a pacing cap, for the venue and date),
 *   2. runs the optional caller guard (e.g. hold-expiry),
 *   3. re-checks conflicting reservations (and holds, when requested),
 *   4. judges the availability gate (when requested; pacing, closures),
 *   5. runs the caller's write, returning its value.
 *
 * The lock + re-check together close the read-committed write-skew window: two
 * concurrent bookings of the same slot serialize on the lock key, and the
 * second sees the first's committed row and is rejected. SSE emission stays
 * with the caller (route handlers own emission for most paths).
 */
export async function bookSlot<T>(intent: BookSlotIntent<T>): Promise<SlotWriteResult<T>> {
  const {
    tableId,
    tableIds,
    combinationId,
    venueId,
    date,
    window: { startTime, endTime },
    excludeReservationId,
    excludeHoldId,
    excludeSessionId,
    checkHoldConflict = false,
    gate,
    guard,
    onUnbookable,
    write,
  } = intent;
  const serviceDays = serviceDayConflictWindow(date);
  const lockTableIds = [...new Set(tableIds?.length ? tableIds : [tableId])].sort();
  const isCombination = Boolean(combinationId) || lockTableIds.length > 1;

  return inVenueTransaction(prisma, venueId, async (tx): Promise<SlotWriteResult<T>> => {
    if (gate && venueId) await tx.$executeRaw(venueShareLockSql(venueId));
    // Pacing is a soft limit for staff, who may override it, so only guests wait here.
    if (gate?.channel === "online" && venueId) {
      await tx.$executeRaw(pacingLockSql(venueId, toDateString(date)));
    }

    for (const lockId of lockTableIds) {
      await tx.$executeRaw(tableAdvisoryLockSql(lockId));
    }

    const fail = async (conflict: SlotConflict): Promise<SlotWriteResult<T>> => {
      if (onUnbookable) await onUnbookable(tx, conflict);
      return { ok: false, conflict };
    };

    const stillTakes = isCombination
      ? await combinationStillTakes(tx, lockTableIds, intent.partySize, combinationId)
      : await tableStillTakes(tx, tableId, intent.partySize, intent.alreadyThere ?? false);
    if (!stillTakes) {
      return fail({ code: "CONFLICT", message: TABLE_CHANGED_MESSAGE });
    }

    if (guard) {
      const guardConflict = await guard(tx);
      if (guardConflict) return fail(guardConflict);
    }

    const tableConflictWhere =
      lockTableIds.length === 1
        ? {
            OR: [
              { tableId: lockTableIds[0] },
              { combination: { members: { some: { tableId: lockTableIds[0] } } } },
            ],
          }
        : {
            OR: [
              { tableId: { in: lockTableIds } },
              { combination: { members: { some: { tableId: { in: lockTableIds } } } } },
            ],
          };

    // A booking whose party has left these tables does not hold them (#14357): look past it.
    const passedOver: string[] = [];
    for (;;) {
      const conflicting = await tx.reservation.findFirst({
        where: {
          ...tableConflictWhere,
          date: serviceDays,
          status: { notIn: [...TABLE_FREE_STATUSES] },
          ...overlapWindow(startTime, endTime),
          id: {
            ...(excludeReservationId ? { not: excludeReservationId } : {}),
            ...(passedOver.length > 0 ? { notIn: passedOver } : {}),
          },
        },
        select: {
          id: true,
          venueId: true,
          tableId: true,
          startTime: true,
          endTime: true,
          combination: { select: { members: { select: { tableId: true } } } },
        },
      });
      if (!conflicting) break;
      if (!(await hasLeft(tx, conflicting, lockTableIds))) {
        return fail({ code: "CONFLICT", message: "Table is not available for this time slot" });
      }
      passedOver.push(conflicting.id);
    }

    if (checkHoldConflict) {
      const conflictingHold = await tx.reservationHold.findFirst({
        where: {
          ...tableConflictWhere,
          date: serviceDays,
          expiresAt: activeHoldWindow(new Date()),
          ...overlapWindow(startTime, endTime),
          ...(excludeHoldId ? { id: { not: excludeHoldId } } : {}),
          ...(excludeSessionId ? { sessionId: { not: excludeSessionId } } : {}),
        },
        select: { id: true },
      });
      if (conflictingHold) {
        return fail({ code: "CONFLICT", message: "Table is not available for this time slot" });
      }
    }

    let gated: { overrideLimits?: SoftLimit[] } = {};
    if (gate && venueId) {
      const verdict = await availabilityVerdict(tx, { ...intent, venueId }, gate);
      if (verdict.conflict) return fail(verdict.conflict);
      gated = { overrideLimits: verdict.overrideLimits };
    }

    const value = await write(tx, gated);
    return { ok: true, value };
  });
}

const GATE_MESSAGE = "Requested time is outside the venue's availability";

/** The availability gate's verdict on this intent's slot: a {@link SlotConflict}, or the limits a staff override passed. */
async function availabilityVerdict(
  tx: Prisma.TransactionClient,
  intent: BookSlotIntent<unknown> & { venueId: string },
  gate: NonNullable<BookSlotIntent<unknown>["gate"]>
): Promise<{ conflict?: SlotConflict; overrideLimits?: SoftLimit[] }> {
  const outcome = await judgeBooking(tx, {
    venueId: intent.venueId,
    tableId: intent.tableId,
    ...(intent.combinationId ? { combinationId: intent.combinationId } : {}),
    ...(gate.sectionId ? { sectionId: gate.sectionId } : {}),
    start: intent.window.startTime,
    serviceDate: Number.isNaN(intent.date.getTime()) ? "invalid" : toDateString(intent.date),
    end: intent.window.endTime,
    partySize: intent.partySize,
    channel: gate.channel,
    override: gate.override,
    movingFrom: gate.movingFrom,
    bookingWindow: gate.bookingWindow,
    priorOverride: gate.priorOverride,
    ignoreBuffer: gate.ignoreBuffer,
    excludeReservationId: intent.excludeReservationId,
    alreadyThere: intent.alreadyThere,
    excludeHoldId: intent.excludeHoldId,
    excludeSessionId: intent.excludeSessionId,
  });
  if (outcome.kind === "conflict") {
    return { conflict: { code: "CONFLICT", message: "Table is not available for this time slot" } };
  }
  if (outcome.kind === "rejected") {
    return {
      conflict: { code: "NOT_BOOKABLE", message: GATE_MESSAGE, rejection: outcome.rejection },
    };
  }
  return { overrideLimits: outcome.overrideLimits };
}
