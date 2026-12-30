/**
 * Completes the booking of a party whose table has been cleared (#14274). It goes through
 * `transitions.updateByStaff`, the same door as a staff PATCH to COMPLETED, so the visit count,
 * event log and post-visit email follow.
 *
 * It waits a few minutes first (#14683). COMPLETED is final, and lets go of the card hold, so a
 * clear by mistake can only be taken back before it: seating the party at the table again does.
 */
import type { FastifyBaseLogger } from "fastify";
import { captureHandledError } from "@mbe/sentry/node";
import { JOB_TYPES, type DepartedPartyPayload } from "../jobs/index.js";
import type { ReservationTransitions } from "../transitions/index.js";
import { prisma } from "./database.js";
import { mayHaveLeft } from "./departed-parties.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { UNDO_WINDOW_MS } from "./party-just-left.js";
import type { reservationService } from "./reservation.js";
import type { ReservationEventActor } from "./reservation-events.js";
import { getCurrentVenueId } from "./venue-context-store.js";

export interface DepartedPartyDeps {
  schedule(
    jobType: typeof JOB_TYPES.DEPARTED_PARTY,
    payload: DepartedPartyPayload,
    delayMs: number,
    jobId: string
  ): Promise<unknown>;
  transitions: Pick<ReservationTransitions, "updateByStaff">;
  reservations: Pick<typeof reservationService, "getById">;
  logger: Pick<FastifyBaseLogger, "error" | "warn">;
}

/**
 * The booking seated at this table whose party has now left all of its tables, else null. Only the
 * table's latest sitting counts, so an earlier party's record never reaches a later booking.
 */
async function departedBooking(
  tableId: string,
  now: Date
): Promise<{ reservationId: string; venueId: string; startTime: string } | null> {
  return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
    const table = await tx.table.findUnique({ where: { id: tableId } });
    if (!table?.venueId) return null;
    const venueId = table.venueId;
    const latestSitting = (id: string) =>
      tx.tableEvent.findFirst({
        where: { tableId: id, venueId, toStatus: "OCCUPIED" },
        orderBy: { createdAt: "desc" },
        select: { reservationId: true },
      });

    const reservationId = (await latestSitting(tableId))?.reservationId;
    if (!reservationId) return null;
    const booking = await tx.reservation.findFirst({
      where: { id: reservationId, venueId, status: "CONFIRMED" },
      select: {
        tableId: true,
        startTime: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
    });
    if (!booking || !mayHaveLeft(booking, now)) return null;

    const held = [
      ...new Set([booking.tableId, ...(booking.combination?.members ?? []).map((m) => m.tableId)]),
    ];
    // A party moved to another table has not left just because its old one was cleared.
    if (!held.includes(tableId)) return null;

    const inUse = await tx.table.findMany({
      where: { venueId, id: { in: held.filter((id) => id !== tableId) }, status: "OCCUPIED" },
      select: { id: true },
    });
    const sittings = await Promise.all(inUse.map(({ id }) => latestSitting(id)));
    return sittings.some((sitting) => sitting?.reservationId === reservationId)
      ? null
      : { reservationId, venueId, startTime: booking.startTime.toISOString() };
  });
}

/** For how long seating the booking at the cleared table again takes the clear back. */
export interface ClearUndo {
  reservationId: string;
  forMs: number;
}

export interface DepartedPartyCompletion {
  /** Null when no booking is to be completed. Never throws: the table is already cleared. */
  tableCleared(
    tableId: string,
    actor: ReservationEventActor,
    now?: Date
  ): Promise<ClearUndo | null>;
  /** Runs once the undo window has passed. */
  complete(payload: DepartedPartyPayload): Promise<void>;
}

export function createDepartedPartyCompletion({
  schedule,
  transitions,
  reservations,
  logger,
}: DepartedPartyDeps): DepartedPartyCompletion {
  async function complete({
    tableId,
    reservationId,
    venueId,
    clearedAt,
    startTime,
    actor,
  }: DepartedPartyPayload): Promise<void> {
    const seatedAgain = await inVenueTransaction(prisma, venueId, (tx) =>
      tx.tableEvent.findFirst({
        where: {
          venueId,
          reservationId,
          toStatus: "OCCUPIED",
          createdAt: { gt: new Date(clearedAt) },
        },
        select: { id: true },
      })
    );
    if (seatedAgain) return;
    const before = await reservations.getById(reservationId);
    if (before?.status !== "CONFIRMED") return;
    // Moved since: it is now a visit still to come, not the one that ended.
    const tables = [before.tableId, ...(before.combinedTableIds ?? [])];
    if (Date.parse(before.startTime) !== Date.parse(startTime) || !tables.includes(tableId)) return;
    const result = await transitions.updateByStaff(before, { status: "COMPLETED" }, actor);
    if (!result.success) {
      logger.warn(
        { tableId, reservationId, refusal: result.refusal },
        "Completing the departed party's booking was refused"
      );
    }
  }

  async function tableCleared(
    tableId: string,
    actor: ReservationEventActor,
    now: Date = new Date()
  ): Promise<ClearUndo | null> {
    try {
      const departed = await departedBooking(tableId, now);
      if (!departed) return null;
      const payload = { tableId, ...departed, clearedAt: now.toISOString(), actor };
      const { reservationId } = departed;
      try {
        const jobId = `${JOB_TYPES.DEPARTED_PARTY}_${reservationId}_${now.getTime()}`;
        await schedule(JOB_TYPES.DEPARTED_PARTY, payload, UNDO_WINDOW_MS, jobId);
      } catch (err) {
        // Better a booking completed with no undo than one left open for good.
        logger.error({ err, tableId, reservationId }, "Scheduling the completion failed");
        captureHandledError(err, { tableId });
        await complete(payload);
        return null;
      }
      return { reservationId, forMs: UNDO_WINDOW_MS };
    } catch (err) {
      logger.error({ err, tableId }, "Completing the departed party's booking failed");
      captureHandledError(err, { tableId });
      return null;
    }
  }

  return { tableCleared, complete };
}
