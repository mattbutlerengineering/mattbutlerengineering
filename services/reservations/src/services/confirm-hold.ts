import type { VenueSettings, ConfirmHoldRequest, GuestNoticeLocale, Reservation } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { assessMemberWindowAccess } from "./guest-reliability.js";
import type { GateRejection } from "./assert-bookable.js";
import { bookSlot } from "./book-slot.js";
import { toReservation } from "./serializers.js";
import {
  recordReservationEvent,
  toEventState,
  SYSTEM_ACTOR,
  type ReservationEventActor,
} from "./reservation-events.js";

type ConfirmHoldErrorCode =
  | "NOT_FOUND"
  | "EXPIRED"
  | "SESSION_MISMATCH"
  | "CONFLICT"
  | "PACING_EXCEEDED"
  | "NOT_BOOKABLE"
  | "MEMBER_REQUIRED"
  | "MEMBER_CAP_REACHED"
  | "MEMBER_SUSPENDED";

export interface ConfirmHoldInput {
  holdId: string;
  sessionId?: string;
  guestDetails: ConfirmHoldRequest;
  userId?: string;
  /**
   * When provided, the hold must belong to this venue. Set by the slug-scoped
   * public route (#4487) so a hold id from one venue cannot be confirmed
   * through another venue's URL. A mismatch is reported as `NOT_FOUND`, never
   * as a distinct error — the caller must not learn the hold exists elsewhere.
   * Checked in the same lookup as the session id, before any write.
   */
  venueId?: string;
  /**
   * The host the guest booked on (e.g. "eat-sheet.com"), resolved by the
   * calling public route from the request's Origin header (#7892). Stored on
   * the reservation so later guest emails brand by it. Undefined/null for
   * non-public confirm paths or an unrecognized origin.
   */
  originHost?: string | null;
  /**
   * The guest's language, a supported notice locale resolved by the public route from the
   * booking widget's locale. Closure notices are written in it; omitted keeps the column's en-US.
   */
  locale?: GuestNoticeLocale;
  /**
   * The email of a verified Regulars Club member token (#9625), resolved by the public route.
   * A hold made in the member window is confirmed only when this equals the guest email.
   */
  memberEmail?: string | null;
  /** Who confirmed; recorded on the `created` event. Defaults to {@link SYSTEM_ACTOR}. */
  actor?: ReservationEventActor;
  /**
   * Runs inside the confirm transaction, after the reservation insert. Throwing
   * rolls the whole confirm back (the hold survives for the caller to release).
   */
  inTransaction?: (tx: Prisma.TransactionClient, reservationId: string) => Promise<void>;
}

export type ConfirmHoldResult =
  | { success: true; reservation: Reservation }
  | {
      success: false;
      error: string;
      errorCode: ConfirmHoldErrorCode;
      /** Set with `NOT_BOOKABLE`: the availability gate's refusal (route answers 422). */
      rejection?: GateRejection;
    };

const normalizeEmail = (email: string) => email.trim().toLowerCase();

function isMemberBooking(memberEmail?: string | null, guestEmail?: string | null): boolean {
  return (
    !!memberEmail && !!guestEmail && normalizeEmail(memberEmail) === normalizeEmail(guestEmail)
  );
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_MEMBER_WEEKLY_CAP = 2;

/**
 * Refuses a member-window booking past the venue's weekly cap, or from a member suspended by
 * no-shows plus late cancels (a cancel inside 24h of the start) of member-window bookings (#9628).
 */
async function memberWindowRefusal(
  venueId: string,
  guestEmail: string
): Promise<{ error: string; errorCode: ConfirmHoldErrorCode } | null> {
  const email = normalizeEmail(guestEmail);
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * MS_PER_DAY);
  const memberBookings = {
    venueId,
    memberWindow: true,
    guestEmail: { equals: email, mode: "insensitive" as const },
  };

  const [venue, guest, weekly, cancelled] = await Promise.all([
    prisma.venue.findUnique({ where: { id: venueId }, select: { settings: true } }),
    prisma.guest.findFirst({ where: { venueId, email }, select: { noShowCount: true } }),
    prisma.reservation.count({
      where: { ...memberBookings, createdAt: { gte: weekAgo }, status: { not: "CANCELLED" } },
    }),
    prisma.reservation.findMany({
      where: { ...memberBookings, status: "CANCELLED" },
      select: { startTime: true, updatedAt: true },
    }),
  ]);
  // updatedAt is the cancel time: a cancelled row is final.
  const lateCancelCount = cancelled.filter(
    (r) => r.startTime.getTime() - r.updatedAt.getTime() < MS_PER_DAY
  ).length;
  const settings = (venue?.settings ?? null) as VenueSettings | null;

  if (
    assessMemberWindowAccess(
      { noShowCount: guest?.noShowCount ?? 0, memberLateCancels: lateCancelCount },
      settings
    ).suspended
  ) {
    return {
      error: "Early booking is paused for this member; please book in the public window",
      errorCode: "MEMBER_SUSPENDED",
    };
  }
  if (weekly >= (settings?.memberWeeklyBookingCap ?? DEFAULT_MEMBER_WEEKLY_CAP)) {
    return {
      error: "This member has reached the weekly limit for early bookings",
      errorCode: "MEMBER_CAP_REACHED",
    };
  }
  return null;
}

/**
 * Orchestrates hold-to-reservation confirmation.
 *
 * Steps:
 * 1. Look up hold by ID
 * 2. If sessionId provided, validate it matches
 * 3. bookSlot: advisory lock -> expiry guard -> conflict re-check -> availability
 *    gate (pacing, closures) -> create reservation -> delete hold
 * 4. Return reservation (the `hold:confirmed` live event is set off by the
 *    reservation-transitions `confirmHold` verb, through the live emitter)
 *
 * The advisory lock, expiry guard, and conflict re-check all run inside
 * the shared {@link bookSlot} seam so two concurrent confirmations (or a confirm
 * racing a walk-in create) on the same table serialize on the lock key and
 * cannot both pass their conflict checks and commit (write-skew double-booking).
 */
export async function confirmHold(input: ConfirmHoldInput): Promise<ConfirmHoldResult> {
  const { holdId, sessionId, guestDetails, userId, venueId, actor = SYSTEM_ACTOR } = input;

  // Step 1: Look up hold
  const hold = await prisma.reservationHold.findUnique({
    where: { id: holdId },
  });

  if (!hold) {
    return { success: false, error: "Hold not found", errorCode: "NOT_FOUND" };
  }

  // Step 1.5: Venue scoping (only when venueId is provided — slug-scoped public path)
  if (venueId !== undefined && hold.venueId !== venueId) {
    return { success: false, error: "Hold not found", errorCode: "NOT_FOUND" };
  }

  // Step 2: Session validation (only when sessionId is provided — internal path)
  if (sessionId !== undefined && hold.sessionId !== sessionId) {
    return {
      success: false,
      error: "Session ID does not match the hold",
      errorCode: "SESSION_MISMATCH",
    };
  }

  // Step 2.5: A member-window hold (#9625) books only for the verified member it was made for,
  // so a leaked hold id cannot turn the early window public. The hold survives for a retry.
  if (hold.memberWindow && !isMemberBooking(input.memberEmail, guestDetails.guestEmail)) {
    return {
      success: false,
      error: "A valid member link for this email is required to book this time",
      errorCode: "MEMBER_REQUIRED",
    };
  }

  // Step 2.6: Abuse limits on the early window (#9628), checked before the slot is written.
  if (hold.memberWindow && guestDetails.guestEmail) {
    const refusal = await memberWindowRefusal(hold.venueId, guestDetails.guestEmail);
    if (refusal) return { success: false, ...refusal };
  }

  // Step 3: Atomic slot write under the advisory lock + transaction.
  const result = await bookSlot({
    tableId: hold.tableId,
    venueId: hold.venueId,
    date: hold.date,
    window: { startTime: hold.startTime, endTime: hold.endTime },
    partySize: hold.partySize,
    excludeHoldId: holdId,
    checkHoldConflict: true,
    // Re-judge the slot against the committed availability, so a closure saved
    // after the hold was created wins over the hold.
    // The booking window is checked here too: it can close on the slot while the hold is held.
    gate: { channel: "online", bookingWindow: { member: hold.memberWindow } },
    // Re-check expiry under the lock so an expired hold never produces a
    // reservation, even if it expired between the lookup and acquiring the lock.
    guard: async () =>
      hold.expiresAt < new Date() ? { code: "EXPIRED", message: "Hold has expired" } : undefined,
    // Every unbookable outcome (expired, conflict, gate refusal) consumes the hold.
    onUnbookable: async (tx) => {
      await tx.reservationHold.delete({ where: { id: holdId } });
    },
    write: async (tx) => {
      const reservation = await tx.reservation.create({
        data: {
          date: hold.date,
          startTime: hold.startTime,
          endTime: hold.endTime,
          partySize: hold.partySize,
          tableId: hold.tableId,
          venueId: hold.venueId,
          guestName: guestDetails.guestName ?? null,
          guestEmail: guestDetails.guestEmail ?? null,
          guestPhone: guestDetails.guestPhone ?? null,
          guestId: guestDetails.guestId ?? null,
          notes: guestDetails.notes ?? null,
          occasion: guestDetails.occasion ?? null,
          seatingPreference: guestDetails.seatingPreference ?? null,
          userId: userId ?? null,
          // Ownership proof for the public deposit route (#6304).
          originSessionId: hold.sessionId,
          memberWindow: hold.memberWindow,
          // The host the guest booked on (#7892); null for non-public confirm
          // paths or an unrecognized origin.
          originHost: input.originHost ?? null,
          ...(input.locale ? { locale: input.locale } : {}),
          status: "CONFIRMED",
        },
        include: {
          table: true,
          guest: { select: { visitCount: true, communicationPreference: true } },
        },
      });

      await recordReservationEvent(tx, {
        reservationId: reservation.id,
        venueId: reservation.venueId,
        kind: "created",
        actor,
        from: null,
        to: toEventState(reservation),
      });

      // Delete the hold in the same transaction as the reservation insert.
      await tx.reservationHold.delete({ where: { id: holdId } });

      await input.inTransaction?.(tx, reservation.id);

      return reservation;
    },
  });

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

  // Step 4: Map to domain type
  return { success: true, reservation: toReservation(result.value) };
}
