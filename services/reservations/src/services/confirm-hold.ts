import type {
  VenueSettings,
  ConfirmHoldRequest,
  GuestNoticeLocale,
  Reservation,
  ReservationSource,
} from "@mbe/types";
import { DEFAULT_MEMBER_WEEKLY_CAP } from "@mbe/types";
import { isPrismaNotFound } from "@mbe/database";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { assessMemberWindowAccess } from "./guest-reliability.js";
import { refused, type Refused } from "./booking-refusal.js";
import { serviceLog } from "./service-log.js";
import { checkExperience } from "./golden-hour.js";
import { bookSlot } from "./book-slot.js";
import { toReservation } from "./serializers.js";
import {
  recordReservationEvent,
  toEventState,
  SYSTEM_ACTOR,
  type ReservationEventActor,
} from "./reservation-events.js";
import { sameEmail } from "./email-match.js";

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
  /** Booking channel attribution (#12879); defaults to "regulars_club" for member holds when omitted. */
  source?: ReservationSource | null;
  /**
   * The email of a verified Regulars Club member token (#9625), resolved by the public route.
   * A hold made in the member window is confirmed only when this equals the guest email.
   */
  memberEmail?: string | null;
  /**
   * The venue requires a deposit for this booking (ADR-040): the reservation is created only once
   * the hold's deposit is authorised (`held`), and is then linked to it. Otherwise the confirm
   * refuses with `payment_required` and the hold survives for the guest to pay and retry.
   */
  depositRequired?: boolean;
  /**
   * Cancels a hold deposit's PaymentIntent when the hold cannot become a reservation after the
   * guest authorised it (expired, or the re-check failed). Nothing is captured.
   */
  voidDeposit?: (depositId: string) => Promise<void>;
  /** Who confirmed; recorded on the `created` event. Defaults to {@link SYSTEM_ACTOR}. */
  actor?: ReservationEventActor;
  /**
   * Runs inside the confirm transaction, after the reservation insert. Throwing
   * rolls the whole confirm back (the hold survives for the caller to release).
   */
  inTransaction?: (tx: Prisma.TransactionClient, reservationId: string) => Promise<void>;
  /**
   * Answer a retried confirm with the booking the first one made from this hold (#15066, #15179),
   * for the session that held it.
   */
  replayEarlierConfirm?: boolean;
}

/** `replayed` marks an earlier confirm's booking: nothing was written, so nothing is announced. */
export type ConfirmHoldResult =
  { success: true; reservation: Reservation; replayed?: true } | Refused;

class HoldConsumedError extends Error {}

/** `hold_id` is the only unique column a confirm can repeat. */
const isUniqueViolation = (err: unknown): boolean =>
  typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";

const normalizeEmail = (email: string) => email.trim().toLowerCase();

function isMemberBooking(memberEmail?: string | null, guestEmail?: string | null): boolean {
  return (
    !!memberEmail && !!guestEmail && normalizeEmail(memberEmail) === normalizeEmail(guestEmail)
  );
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Refuses a member-window booking past the venue's weekly cap, or from a member suspended by
 * no-shows plus late cancels (the member's own, inside 24h of the start) of member-window bookings
 * (#9628).
 */
async function memberWindowRefusal(venueId: string, guestEmail: string): Promise<Refused | null> {
  const email = normalizeEmail(guestEmail);
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * MS_PER_DAY);
  const memberBookings = {
    venueId,
    memberWindow: true,
    guestEmail: sameEmail(email),
  };

  const [venue, guest, weekly, cancelled] = await Promise.all([
    prisma.venue.findUnique({ where: { id: venueId }, select: { settings: true } }),
    // A profile can hold the email in another case, and two can differ only by that.
    prisma.guest.findFirst({
      where: { venueId, email: sameEmail(email) },
      orderBy: { noShowCount: "desc" },
      select: { noShowCount: true },
    }),
    prisma.reservation.count({
      where: { ...memberBookings, createdAt: { gte: weekAgo }, status: { not: "CANCELLED" } },
    }),
    prisma.reservation.findMany({
      where: { ...memberBookings, status: "CANCELLED" },
      select: {
        startTime: true,
        updatedAt: true,
        cancellationReason: true,
        closureOutcomes: { where: { action: "cancel" }, select: { id: true } },
        events: {
          where: { kind: "cancelled" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { createdAt: true },
        },
      },
    }),
  ]);
  // The history has the cancel time; updatedAt moves on when staff edit a cancelled booking
  // (#14572), so it only stands in where no event was written. A closure's cancel is the venue's,
  // not the member's; the reason alone proves nothing, since a guest's own cancel can send any text.
  const lateCancelCount = cancelled.filter(
    (r) =>
      !(r.cancellationReason === "venue_closure" && (r.closureOutcomes?.length ?? 0) > 0) &&
      r.startTime.getTime() - (r.events?.[0]?.createdAt ?? r.updatedAt).getTime() < MS_PER_DAY
  ).length;
  const settings = (venue?.settings ?? null) as VenueSettings | null;

  if (
    assessMemberWindowAccess(
      { noShowCount: guest?.noShowCount ?? 0, memberLateCancels: lateCancelCount },
      settings
    ).suspended
  ) {
    return refused({ kind: "member_suspended" });
  }
  if (weekly >= (settings?.memberWeeklyBookingCap ?? DEFAULT_MEMBER_WEEKLY_CAP)) {
    return refused({ kind: "member_cap_reached" });
  }
  return null;
}

const findHold = (holdId: string) =>
  prisma.reservationHold.findUnique({
    where: { id: holdId },
    include: { combination: { select: { members: { select: { tableId: true } } } } },
  });

type HoldRow = NonNullable<Awaited<ReturnType<typeof findHold>>>;

/** The booking an earlier confirm made from this hold, whatever its status is now. */
async function findReplay({
  holdId,
  venueId,
  sessionId,
}: ConfirmHoldInput): Promise<ConfirmHoldResult | null> {
  if (!venueId || !sessionId) return null;
  const booked = await prisma.reservation.findFirst({
    where: { venueId, holdId, originSessionId: sessionId },
    include: {
      table: true,
      guest: { select: { visitCount: true, communicationPreference: true } },
    },
  });
  return booked ? { success: true, reservation: toReservation(booked), replayed: true } : null;
}

/**
 * Confirms a hold. A refused public retry answers with the booking the first confirm made: its
 * hold is gone, or its twin in flight took the table. A wrong session stays refused.
 */
export async function confirmHold(input: ConfirmHoldInput): Promise<ConfirmHoldResult> {
  const hold = await findHold(input.holdId);
  const result = hold ? await bookHold(input, hold) : refused({ kind: "hold_not_found" });
  if (result.success || !input.replayEarlierConfirm) return result;
  if (result.refusal.kind === "hold_session_mismatch") return result;
  return (await findReplay(input)) ?? result;
}

/**
 * Orchestrates hold-to-reservation confirmation.
 *
 * Steps:
 * 1. Hold looked up by ID (by {@link confirmHold})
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
async function bookHold(input: ConfirmHoldInput, hold: HoldRow): Promise<ConfirmHoldResult> {
  const { holdId, sessionId, guestDetails, userId, venueId, actor = SYSTEM_ACTOR } = input;

  // Step 1.5: Venue scoping (only when venueId is provided — slug-scoped public path)
  if (venueId !== undefined && hold.venueId !== venueId) {
    return refused({ kind: "hold_not_found" });
  }

  // Step 2: Session validation (only when sessionId is provided — internal path)
  if (sessionId !== undefined && hold.sessionId !== sessionId) {
    return refused({ kind: "hold_session_mismatch" });
  }

  // Step 2.5: A member-window hold (#9625) books only for the verified member it was made for,
  // so a leaked hold id cannot turn the early window public. The hold survives for a retry.
  if (hold.memberWindow && !isMemberBooking(input.memberEmail, guestDetails.guestEmail)) {
    return refused({ kind: "member_required" });
  }

  // Step 2.6: Abuse limits on the early window (#9628), checked before the slot is written.
  if (hold.memberWindow && guestDetails.guestEmail) {
    const refusal = await memberWindowRefusal(hold.venueId, guestDetails.guestEmail);
    if (refusal) return refusal;
  }

  // Step 2.7: Payment comes before confirmation (ADR-040). Without an authorised deposit the
  // hold stays and no reservation is made. An expired hold falls through to the expiry guard
  // below, which ends the flow and voids whatever the guest authorised.
  // The hold's deposit is looked up whether or not the caller says one is required: a deposit the
  // guest authorised is always linked or voided, never left authorised against a booking without it.
  const holdDeposit = await prisma.deposit.findUnique({ where: { holdId } });
  const authorised = holdDeposit?.status === "held";
  // Read the fee snapshotted on the hold at creation time: "Any table" holds carry null (free),
  // and mid-checkout table price edits cannot mutate an active hold (#12876).
  const holdUpgradeFeeCents = (hold as { upgradeFeeCents?: number | null }).upgradeFeeCents ?? 0;
  // Public callers pass a boolean `depositRequired`; staff callers omit it (`undefined`).
  // A paid table upgrade requires payment on public confirms even when the venue's base deposit is off (#12876).
  const paymentRequired =
    Boolean(input.depositRequired) ||
    (input.depositRequired !== undefined && holdUpgradeFeeCents > 0);
  if (paymentRequired && !authorised && hold.expiresAt >= new Date()) {
    return refused({ kind: "payment_required" });
  }
  // Voiding asks Stripe, so it never happens inside the slot transaction, where other guests wait on
  // its locks (#15308). The deposit is visible to its venue only through the hold row (RLS): once
  // that row is deleted it can no longer be read, let alone cancelled.
  // Not required of this guest and never authorised: cancel it rather than orphan it.
  if (holdDeposit && !authorised) await input.voidDeposit?.(holdDeposit.id);

  // Step 3: Atomic slot write under the advisory lock + transaction.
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
      excludeHoldId: holdId,
      checkHoldConflict: true,
      // Re-judge the slot against the committed availability, so a closure saved
      // after the hold was created wins over the hold.
      // The booking window is checked here too: it can close on the slot while the hold is held.
      gate: {
        channel: "online",
        bookingWindow: { member: hold.memberWindow },
        ...(hold.preferredSectionId ? { sectionId: hold.preferredSectionId } : {}),
      },
      // Re-check expiry under the lock so an expired hold never produces a
      // reservation, even if it expired between the lookup and acquiring the lock.
      guard: async (tx) => {
        if (hold.expiresAt <= new Date()) return { code: "EXPIRED", message: "Hold has expired" };
        if (hold.experience)
          return checkExperience(
            tx,
            hold.venueId,
            hold.experience,
            hold.startTime,
            hold.endTime,
            hold.partySize
          );
        return undefined;
      },
      // Every unbookable outcome (expired, conflict, gate refusal) consumes the hold.
      onUnbookable: async (tx) => {
        // A deposit is voided outside this transaction and is reachable only through the hold, so
        // the hold is ended, which frees the table now. The expiry sweep deletes it once the
        // deposit is released (#15308).
        if (holdDeposit) {
          const now = new Date();
          await tx.reservationHold.updateMany({
            where: { id: holdId, expiresAt: { gt: now } },
            data: { expiresAt: now },
          });
          return;
        }
        try {
          await tx.reservationHold.delete({ where: { id: holdId } });
        } catch (err: unknown) {
          if (!isPrismaNotFound(err)) throw err;
        }
      },
      write: async (tx) => {
        const reservation = await tx.reservation.create({
          data: {
            ...(hold.experience ? { experience: hold.experience } : {}),
            date: hold.date,
            startTime: hold.startTime,
            endTime: hold.endTime,
            partySize: hold.partySize,
            tableId: hold.tableId,
            ...(hold.combinationId ? { combinationId: hold.combinationId } : {}),
            ...(hold.preferredSectionId ? { preferredSectionId: hold.preferredSectionId } : {}),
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
            holdId,
            memberWindow: hold.memberWindow,
            // The host the guest booked on (#7892); null for non-public confirm
            // paths or an unrecognized origin.
            originHost: input.originHost ?? null,
            ...(input.source !== undefined || hold.memberWindow
              ? { source: input.source ?? (hold.memberWindow ? "regulars_club" : null) }
              : {}),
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

        // The authorised deposit follows the hold into the reservation, in the same transaction.
        if (holdDeposit && authorised) {
          const linked = await tx.deposit.updateMany({
            where: { id: holdDeposit.id, reservationId: null, status: "held" },
            // holdId is cleared: the hold row is deleted next, and the RLS policy needs every id a
            // deposit carries to resolve to its venue.
            data: { reservationId: reservation.id, holdId: null },
          });
          if (linked.count !== 1) {
            throw new Error(`deposit ${holdDeposit.id} is no longer held and unlinked`);
          }
        }

        // Delete the hold in the same transaction as the reservation insert. One that a refusal has
        // ended meanwhile books nothing.
        try {
          await tx.reservationHold.delete({
            where: { id: holdId, expiresAt: { gte: new Date() } },
          });
        } catch (err: unknown) {
          if (isPrismaNotFound(err)) throw new HoldConsumedError();
          throw err;
        }

        await input.inTransaction?.(tx, reservation.id);

        return reservation;
      },
    });
  } catch (err: unknown) {
    // One hold makes one booking, so a twin's insert fails when the first one got there (#15179).
    if (err instanceof HoldConsumedError || isUniqueViolation(err)) {
      return refused({ kind: "hold_not_found" });
    }
    throw err;
  }

  if (!result.ok) {
    const { conflict } = result;
    if (holdDeposit && authorised) {
      try {
        await input.voidDeposit?.(holdDeposit.id);
      } catch (err: unknown) {
        // The expiry sweep tries again before it deletes the hold.
        serviceLog().warn(
          { err, holdId, depositId: holdDeposit.id },
          "could not release the deposit of a refused booking"
        );
      }
    }
    if (conflict.code === "NOT_BOOKABLE") {
      return refused({ kind: "gate_rejected", rejection: conflict.rejection });
    }
    if (conflict.code === "EXPIRED") {
      return refused({ kind: "hold_expired" });
    }
    return refused({ kind: "unavailable", detail: "Time slot is no longer available" });
  }

  if (hold.experience)
    serviceLog().info(
      {
        venueId: hold.venueId,
        time: hold.startTime.toISOString(),
        id: (hold.experience as { id: string }).id,
      },
      "experience_confirmed"
    );
  // Step 4: Map to domain type
  return { success: true, reservation: toReservation(result.value) };
}
