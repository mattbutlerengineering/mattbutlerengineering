import { Prisma } from "../generated/prisma/index.js";
import { isPrismaNotFound } from "@mbe/database";
import { checkExperience } from "./golden-hour.js";
import type { Occasion, Reservation, SeatingPreference } from "@mbe/types";
import { prisma } from "./database.js";
import { bookSlot } from "./book-slot.js";
import type { GateRejection } from "./assert-bookable.js";
import { toReservation } from "./serializers.js";
import { NOT_BOOKED_STATUSES } from "./slot-rules.js";
import { expireActiveTimeUpgradeAuthorizations } from "./time-upgrade-authorization.js";
import {
  SYSTEM_ACTOR,
  recordReservationEvent,
  toEventState,
  type ReservationEventActor,
} from "./reservation-events.js";

type MoveToHoldErrorCode =
  | "NOT_FOUND"
  | "EXPIRED"
  | "SESSION_MISMATCH"
  | "CONFLICT"
  | "STATE_CONFLICT"
  | "PACING_EXCEEDED"
  | "NOT_BOOKABLE";

class HoldConsumedError extends Error {}

export interface MoveToHoldInput {
  /** The existing reservation to move. Its status is never changed. */
  reservation: Reservation;
  holdId: string;
  /** Session that owns the hold; must match. */
  sessionId: string;
  /**
   * Venue the caller is scoped to. A hold from another venue is reported as
   * `NOT_FOUND`, never as a distinct error, so its existence does not leak.
   */
  venueId: string;
  /** Written in the same transaction as the move when provided. */
  notes?: string;
  /** Written with the move when provided, like `notes`. */
  occasion?: Occasion;
  seatingPreference?: SeatingPreference;
  /** Who moved it; recorded on the `moved` event. Defaults to {@link SYSTEM_ACTOR}. */
  actor?: ReservationEventActor;
}

export type MoveToHoldResult =
  | { success: true; reservation: Reservation }
  | {
      success: false;
      error: string;
      errorCode: MoveToHoldErrorCode;
      /** Set with `NOT_BOOKABLE`: the availability gate's refusal. */
      rejection?: GateRejection;
    };

/**
 * Atomically moves an existing reservation onto a guest's hold.
 *
 * The move runs through {@link bookSlot} keyed on the hold's table and window,
 * excluding the reservation itself and the hold from the conflict re-check. In
 * one transaction it rewrites the reservation's date, times, table and party
 * size from the hold and deletes the hold. If the slot is lost (expired,
 * conflict, gate refusal) nothing is written, so the original booking is untouched.
 * `status` is never written.
 */
export async function moveReservationToHold(input: MoveToHoldInput): Promise<MoveToHoldResult> {
  const { reservation, holdId, sessionId, venueId, notes, actor = SYSTEM_ACTOR } = input;
  const { occasion, seatingPreference } = input;

  if (NOT_BOOKED_STATUSES.includes(reservation.status) || reservation.status === "COMPLETED") {
    return {
      success: false,
      error: "This reservation can no longer be modified.",
      errorCode: "STATE_CONFLICT",
    };
  }

  const hold = await prisma.reservationHold.findUnique({
    where: { id: holdId },
    include: { combination: { select: { members: { select: { tableId: true } } } } },
  });
  if (!hold || hold.venueId !== venueId) {
    return { success: false, error: "Hold not found", errorCode: "NOT_FOUND" };
  }
  if (hold.sessionId !== sessionId) {
    return {
      success: false,
      error: "Session ID does not match the hold",
      errorCode: "SESSION_MISMATCH",
    };
  }

  const holdTableIds = hold.combination?.members.map((m) => m.tableId);
  let result;
  try {
    result = await bookSlot({
      tableId: hold.tableId,
      ...(holdTableIds && holdTableIds.length > 0 ? { tableIds: holdTableIds } : {}),
      ...(hold.combinationId ? { combinationId: hold.combinationId } : {}),
      venueId: hold.venueId,
      date: hold.date,
      window: { startTime: hold.startTime, endTime: hold.endTime },
      partySize: hold.partySize,
      excludeReservationId: reservation.id,
      excludeHoldId: holdId,
      checkHoldConflict: true,
      gate: {
        channel: "online",
        bookingWindow: { member: hold.memberWindow },
        ...(hold.preferredSectionId ? { sectionId: hold.preferredSectionId } : {}),
      },
      guard: async (tx) => {
        if (hold.expiresAt <= new Date()) return { code: "EXPIRED", message: "Hold has expired" };
        if (hold.experience)
          return checkExperience(
            tx,
            venueId,
            hold.experience,
            hold.startTime,
            hold.endTime,
            hold.partySize
          );
        return undefined;
      },
      write: async (tx) => {
        let updated;
        try {
          updated = await tx.reservation.update({
            // Status + start CAS (matching reservation.ts#updateWithConflictCheck):
            // a closure, cancellation, or concurrent edit that changed this booking
            // since `reservation` was loaded misses with P2025 instead of overwriting
            // a cancelled/moved booking and deleting the hold.
            where: {
              id: reservation.id,
              status: reservation.status,
              startTime: new Date(reservation.startTime),
            },
            data: {
              experience: hold.experience ?? Prisma.DbNull,
              date: hold.date,
              startTime: hold.startTime,
              endTime: hold.endTime,
              tableId: hold.tableId,
              combinationId: hold.combinationId ?? null,
              preferredSectionId: hold.preferredSectionId ?? null,
              partySize: hold.partySize,
              ...(notes !== undefined && { notes }),
              ...(occasion !== undefined && { occasion }),
              ...(seatingPreference !== undefined && { seatingPreference }),
            },
            include: {
              table: true,
              guest: { select: { visitCount: true, communicationPreference: true } },
            },
          });
        } catch (err: unknown) {
          if (isPrismaNotFound(err)) return null;
          throw err;
        }
        await recordReservationEvent(tx, {
          reservationId: reservation.id,
          venueId: reservation.venueId,
          kind: "moved",
          actor,
          from: toEventState({
            ...reservation,
            date: new Date(reservation.date),
            startTime: new Date(reservation.startTime),
            endTime: new Date(reservation.endTime),
          }),
          to: toEventState(updated),
        });
        try {
          await tx.reservationHold.delete({ where: { id: holdId } });
        } catch (err: unknown) {
          if (isPrismaNotFound(err)) throw new HoldConsumedError();
          throw err;
        }
        await expireActiveTimeUpgradeAuthorizations(tx, {
          venueId: reservation.venueId,
          reservationId: reservation.id,
          reason: "manual_edit",
        });
        return updated;
      },
    });
  } catch (err: unknown) {
    if (err instanceof HoldConsumedError) {
      return { success: false, error: "Hold not found", errorCode: "NOT_FOUND" };
    }
    throw err;
  }

  if (!result.ok) {
    const { conflict } = result;
    if (conflict.code === "NOT_BOOKABLE") {
      const { message: error, rejection } = conflict;
      return { success: false, error, errorCode: "NOT_BOOKABLE", rejection };
    }
    if (conflict.code === "EXPIRED") {
      return { success: false, error: "Hold has expired", errorCode: "EXPIRED" };
    }
    return { success: false, error: "Time slot is no longer available", errorCode: "CONFLICT" };
  }

  if (!result.value) {
    return {
      success: false,
      error:
        "This reservation was updated or cancelled while you were modifying it. Please refresh and try again.",
      errorCode: "STATE_CONFLICT",
    };
  }

  return { success: true, reservation: toReservation(result.value) };
}
