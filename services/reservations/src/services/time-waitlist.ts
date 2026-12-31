import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  addDays,
  localDateTimeOf,
  runPipeline,
  runPipelineV2,
  serviceDayInstant,
  type BookingSnapshot,
  type BookingSnapshotV2,
  type ReasonCode,
} from "@mbe/availability";
import {
  resolveGuestNoticeLocale,
  type ReservationHold,
  type TimeWaitlistEligibleReason,
  type TimeWaitlistStatus,
  type VenueSettings,
} from "@mbe/types";
import { JOB_TYPES } from "../jobs/job-types.js";
import { prisma } from "./database.js";
import { loadAvailabilitySnapshot, VenueNotFoundError } from "./availability-snapshot.js";
import { bookingWindow, NOT_BOOKED_STATUSES } from "./slot-rules.js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { getPhoneCountry } from "./venue-phone-country.js";
import { holdService, type CreateHoldResult } from "./hold.js";
import { serviceLog } from "./service-log.js";
import {
  evaluateTimeWaitlistEligibility,
  formatMinuteHHMM,
  parseRequestedTimeMinute,
  type TimeWaitlistIneligibleReason,
} from "./time-waitlist-eligibility.js";

export {
  evaluateTimeWaitlistEligibility,
  type TimeWaitlistIneligibleReason,
} from "./time-waitlist-eligibility.js";

/** Claim window for a future-date time-based waitlist offer: 30 minutes (ADR-042). */
export const TIME_WAITLIST_CLAIM_WINDOW_MS = 30 * 60 * 1000;

/** Minutes. Few parties stay longer, so a freed booking rarely opens a time further ahead of it. */
export const LONG_VISIT_MIN = 4 * 60;

// ── Persistence contract & service ───────────────────────────────────────────

export interface TimeWaitlistEntryRecord {
  id: string;
  venueId: string;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  status: TimeWaitlistStatus;
  claimToken: string | null;
  offerExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface CreateTimeWaitlistStoreInput {
  venueId: string;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  createdAt?: Date;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface TimeWaitlistStore {
  create(data: CreateTimeWaitlistStoreInput): Promise<TimeWaitlistEntryRecord>;
  findById(id: string): Promise<TimeWaitlistEntryRecord | null>;
  findByClaimToken(claimToken: string): Promise<TimeWaitlistEntryRecord | null>;
  /** Longest-waiting first. */
  findWaitingForDate(venueId: string, serviceDate: string): Promise<TimeWaitlistEntryRecord[]>;
  /**
   * The ids of the waiting entries whose guest claimed an offer for that date and has a booking
   * for it (#14922). The claim is what shows the phone is theirs: the offer was texted to it.
   * An entry they made after booking is not one of these: they still want that time (#15188).
   */
  findAlreadyBooked(
    venueId: string,
    serviceDate: string,
    waiting: readonly Pick<TimeWaitlistEntryRecord, "id" | "guestPhone" | "createdAt">[]
  ): Promise<ReadonlySet<string>>;
  findActiveOfferedForSlot(
    venueId: string,
    serviceDate: string,
    requestedTime: string,
    now: Date
  ): Promise<TimeWaitlistEntryRecord | null>;
  expireOverdueOffersForSlot(
    venueId: string,
    serviceDate: string,
    requestedTime: string,
    now: Date
  ): Promise<number>;
  markOffered(
    id: string,
    claimToken: string,
    offerExpiresAt: Date
  ): Promise<TimeWaitlistEntryRecord | null>;
  /** Back to WAITING, only while this very offer stands; false when it no longer does. */
  revertOffered(id: string, claimToken: string): Promise<boolean>;
  /**
   * Back to WAITING, in the place they had, when the offered table has gone. The token stays, so
   * the texted link still finds them. False when this offer no longer stands.
   */
  returnToLine(id: string, claimToken: string): Promise<boolean>;
  /**
   * Also from WAITING, while the token is still this offer's: a second tap, refused by the first
   * one's own hold, may have put the guest back in line before the first tap finished.
   */
  markClaimed(
    id: string,
    claimToken: string,
    sessionId: string
  ): Promise<TimeWaitlistEntryRecord | null>;
  markExpired(id: string): Promise<TimeWaitlistEntryRecord | null>;
  markCancelled(
    id: string
  ): Promise<{ entry: TimeWaitlistEntryRecord; previousStatus: TimeWaitlistStatus } | null>;
  expirePastDates(venueId: string, todayDate: string): Promise<number>;
  listForVenue(venueId: string, serviceDate?: string): Promise<TimeWaitlistEntryRecord[]>;
}

export interface TimeWaitlistOfferNotification {
  id: string;
  venueId: string;
  venueName: string;
  venueSlug: string;
  guestPhone: string;
  guestName: string;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  claimToken: string;
  offerExpiresAt: Date;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface TimeWaitlistServiceDeps {
  store: TimeWaitlistStore;
  loadSnapshot(
    venueId: string,
    serviceDate: string,
    now: Date
  ): Promise<{
    snapshot: BookingSnapshot;
    snapshotV2?: BookingSnapshotV2;
    venueSettings: VenueSettings | null;
    venueName: string;
    venueSlug: string;
  } | null>;
  notifyOffer(input: TimeWaitlistOfferNotification): Promise<void>;
  scheduleExpiry(input: {
    timeWaitlistEntryId: string;
    venueId: string;
    delayMs: number;
    jobId: string;
  }): Promise<void>;
  createHold(
    input: {
      venueId: string;
      date: string;
      time: string;
      partySize: number;
    },
    sessionId: string
  ): Promise<CreateHoldResult>;
  releaseHold?: (holdId: string, sessionId: string) => Promise<boolean>;
  /** Told of each claimed hold, so that its table moves on if the guest never books (#14291). */
  watchHold?: (hold: ReservationHold) => Promise<void>;
}

export interface JoinTimeWaitlistInput {
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export type JoinTimeWaitlistResult =
  | { ok: true; entry: TimeWaitlistEntryRecord }
  | { ok: false; reason: TimeWaitlistIneligibleReason | "venue_not_found" };

export type ClaimTimeWaitlistResult =
  | { ok: true; hold: ReservationHold; sessionId: string; entry: TimeWaitlistEntryRecord }
  | {
      ok: false;
      reason:
        "not_found" | "offer_expired" | "not_offered" | "already_claimed" | "no_longer_available";
      code?: ReasonCode;
      /** The guest is back in line, in the place they had. */
      keptPlace?: boolean;
    };

/** One per offer, not per entry: a guest who keeps their place can be offered a time twice. */
function expiryJobId(entryId: string, claimToken: string): string {
  const offer = createHash("sha256").update(claimToken).digest("hex").slice(0, 16);
  return `${JOB_TYPES.TIME_WAITLIST_EXPIRY}_${entryId}_${offer}`;
}

function isRecordNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2025";
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

/** Exported for tests. */
export function createPrismaTimeWaitlistStore(): TimeWaitlistStore {
  return {
    create(data) {
      return prisma.timeWaitlistEntry.create({
        data: {
          venueId: data.venueId,
          serviceDate: data.serviceDate,
          requestedTime: data.requestedTime,
          partySize: data.partySize,
          guestName: data.guestName,
          guestPhone: data.guestPhone,
          ...(data.locale ? { locale: data.locale } : {}),
          ...(data.createdAt ? { createdAt: data.createdAt } : {}),
        },
      });
    },
    findById(id) {
      return prisma.timeWaitlistEntry.findUnique({ where: { id } });
    },
    findByClaimToken(claimToken) {
      return prisma.timeWaitlistEntry.findUnique({ where: { claimToken } });
    },
    findWaitingForDate(venueId, serviceDate) {
      return prisma.timeWaitlistEntry.findMany({
        where: { venueId, serviceDate, status: "WAITING" },
        orderBy: { createdAt: "asc" },
      });
    },
    async findAlreadyBooked(venueId, serviceDate, waiting) {
      const claimed = await prisma.timeWaitlistEntry.findMany({
        where: { venueId, serviceDate, status: "CLAIMED" },
        select: { guestPhone: true, claimSessionId: true, updatedAt: true },
      });
      if (claimed.length === 0) return new Set();

      const [bookings, country] = await Promise.all([
        prisma.reservation.findMany({
          where: {
            venueId,
            date: new Date(serviceDate),
            status: { notIn: [...NOT_BOOKED_STATUSES] },
          },
          select: {
            createdAt: true,
            originSessionId: true,
            guestPhone: true,
            guest: { select: { phone: true } },
          },
        }),
        getPhoneCountry(prisma, venueId),
      ]);
      const phoneOf = (phone: string | null | undefined) => normalizeGuestPhone(phone, country);
      // When each guest last booked, by the phone their offer was texted to.
      const bookedAt = new Map<string, Date>();
      // Nothing changes an entry after its claim, so `updatedAt` is when it was claimed.
      for (const { guestPhone, claimSessionId, updatedAt } of claimed) {
        const phone = phoneOf(guestPhone);
        if (phone === null) continue;
        for (const booking of bookings) {
          // The booking form takes a phone or an email, so the claimed table's booking may have no
          // phone: the session finds it. The phone finds a guest who claims in one session and
          // starts over in another. A booking from before the claim is another table, and leaves
          // them in line (#15187).
          const isTheirs =
            (claimSessionId !== null && booking.originSessionId === claimSessionId) ||
            (booking.createdAt >= updatedAt &&
              phoneOf(booking.guestPhone ?? booking.guest?.phone) === phone);
          const last = bookedAt.get(phone);
          if (isTheirs && (!last || booking.createdAt > last)) {
            bookedAt.set(phone, booking.createdAt);
          }
        }
      }
      const hasBookedSinceJoining = (entry: (typeof waiting)[number]) => {
        const phone = phoneOf(entry.guestPhone);
        const last = phone === null ? undefined : bookedAt.get(phone);
        return last !== undefined && last >= entry.createdAt;
      };
      return new Set(waiting.filter(hasBookedSinceJoining).map((entry) => entry.id));
    },
    findActiveOfferedForSlot(venueId, serviceDate, requestedTime, now) {
      return prisma.timeWaitlistEntry.findFirst({
        where: {
          venueId,
          serviceDate,
          requestedTime,
          status: "OFFERED",
          offerExpiresAt: { gt: now },
        },
      });
    },
    async expireOverdueOffersForSlot(venueId, serviceDate, requestedTime, now) {
      const result = await prisma.timeWaitlistEntry.updateMany({
        where: {
          venueId,
          serviceDate,
          requestedTime,
          status: "OFFERED",
          offerExpiresAt: { lte: now },
        },
        data: { status: "EXPIRED" },
      });
      return result.count;
    },
    async markOffered(id, claimToken, offerExpiresAt) {
      try {
        return await prisma.timeWaitlistEntry.update({
          where: { id, status: "WAITING" },
          data: { status: "OFFERED", claimToken, offerExpiresAt },
        });
      } catch (err) {
        if (isRecordNotFound(err)) return null;
        throw err;
      }
    },
    async revertOffered(id, claimToken) {
      const result = await prisma.timeWaitlistEntry.updateMany({
        where: { id, status: "OFFERED", claimToken },
        data: { status: "WAITING", claimToken: null, offerExpiresAt: null },
      });
      return result.count > 0;
    },
    async returnToLine(id, claimToken) {
      const result = await prisma.timeWaitlistEntry.updateMany({
        where: { id, status: "OFFERED", claimToken },
        data: { status: "WAITING", offerExpiresAt: null },
      });
      return result.count > 0;
    },
    async markClaimed(id, claimToken, sessionId) {
      try {
        return await prisma.timeWaitlistEntry.update({
          where: { id, claimToken, status: { in: ["OFFERED", "WAITING"] } },
          data: { status: "CLAIMED", claimSessionId: sessionId },
        });
      } catch (err) {
        if (isRecordNotFound(err)) return null;
        throw err;
      }
    },
    async markExpired(id) {
      try {
        return await prisma.timeWaitlistEntry.update({
          where: { id, status: "OFFERED" },
          data: { status: "EXPIRED" },
        });
      } catch (err) {
        if (isRecordNotFound(err)) return null;
        throw err;
      }
    },
    async markCancelled(id) {
      const existing = await prisma.timeWaitlistEntry.findUnique({ where: { id } });
      if (!existing || (existing.status !== "WAITING" && existing.status !== "OFFERED")) {
        return null;
      }
      try {
        const entry = await prisma.timeWaitlistEntry.update({
          where: { id, status: existing.status },
          data: { status: "CANCELLED", claimToken: null, offerExpiresAt: null },
        });
        return { entry, previousStatus: existing.status };
      } catch (err) {
        if (!isRecordNotFound(err)) throw err;
        // A WAITING entry may have transitioned to OFFERED concurrently; cancel the
        // live offer and report previousStatus = "OFFERED" so the caller passes the slot on.
        if (existing.status === "WAITING") {
          try {
            const entry = await prisma.timeWaitlistEntry.update({
              where: { id, status: "OFFERED" },
              data: { status: "CANCELLED", claimToken: null, offerExpiresAt: null },
            });
            return { entry, previousStatus: "OFFERED" };
          } catch (retryErr) {
            if (isRecordNotFound(retryErr)) return null;
            throw retryErr;
          }
        }
        return null;
      }
    },
    async expirePastDates(venueId, todayDate) {
      const result = await prisma.timeWaitlistEntry.updateMany({
        where: {
          venueId,
          status: { in: ["WAITING", "OFFERED"] },
          serviceDate: { lt: todayDate },
        },
        data: { status: "EXPIRED" },
      });
      return result.count;
    },
    listForVenue(venueId, serviceDate) {
      return prisma.timeWaitlistEntry.findMany({
        where: {
          venueId,
          ...(serviceDate ? { serviceDate } : {}),
        },
        orderBy: [{ serviceDate: "asc" }, { requestedTime: "asc" }, { createdAt: "asc" }],
      });
    },
  };
}

export function createTimeWaitlistService(deps: TimeWaitlistServiceDeps) {
  const { store, loadSnapshot, notifyOffer, scheduleExpiry, createHold, releaseHold, watchHold } =
    deps;

  async function checkEligibility(
    venueId: string,
    input: { serviceDate: string; requestedTime: string; partySize: number },
    now: Date = new Date()
  ): Promise<
    { eligible: true; code: TimeWaitlistEligibleReason } | { eligible: false; reason: string }
  > {
    const loaded = await loadSnapshot(venueId, input.serviceDate, now);
    if (!loaded) return { eligible: false, reason: "venue_not_found" };

    const verdict = evaluateTimeWaitlistEligibility({
      snapshot: loaded.snapshot,
      venueSettings: loaded.venueSettings,
      serviceDate: input.serviceDate,
      requestedTime: input.requestedTime,
      partySize: input.partySize,
      now,
    });
    if (!verdict.eligible) return { eligible: false, reason: verdict.reason };
    return { eligible: true, code: verdict.code };
  }

  async function join(
    venueId: string,
    input: JoinTimeWaitlistInput,
    now: Date = new Date()
  ): Promise<JoinTimeWaitlistResult> {
    const loaded = await loadSnapshot(venueId, input.serviceDate, now);
    if (!loaded) return { ok: false, reason: "venue_not_found" };

    const verdict = evaluateTimeWaitlistEligibility({
      snapshot: loaded.snapshot,
      venueSettings: loaded.venueSettings,
      serviceDate: input.serviceDate,
      requestedTime: input.requestedTime,
      partySize: input.partySize,
      now,
    });
    if (!verdict.eligible) return { ok: false, reason: verdict.reason };

    const entry = await store.create({
      venueId,
      serviceDate: input.serviceDate,
      requestedTime: input.requestedTime,
      partySize: input.partySize,
      guestName: input.guestName,
      guestPhone: input.guestPhone,
      ...(input.locale ? { locale: resolveGuestNoticeLocale(input.locale) } : {}),
      createdAt: now,
    });
    return { ok: true, entry };
  }

  /** False when the offer stands after all (claimed meanwhile, or the undo failed). */
  async function undoUndeliveredOffer(
    venueId: string,
    entryId: string,
    claimToken: string
  ): Promise<boolean> {
    try {
      return await store.revertOffered(entryId, claimToken);
    } catch (err) {
      serviceLog().warn(
        { err, venueId, timeWaitlistEntryId: entryId },
        "could not undo undelivered time-waitlist offer"
      );
      return false;
    }
  }

  /**
   * Whether a time already has an offer out, which nobody else may be offered over. Closes any
   * offer for it that has run out first.
   */
  async function isOnOffer(
    venueId: string,
    serviceDate: string,
    requestedTime: string,
    now: Date
  ): Promise<boolean> {
    await store.expireOverdueOffersForSlot(venueId, serviceDate, requestedTime, now);
    return (
      (await store.findActiveOfferedForSlot(venueId, serviceDate, requestedTime, now)) !== null
    );
  }

  /** Not knowing who has booked costs one needless text, never someone's offer. */
  async function alreadyBooked(
    venueId: string,
    serviceDate: string,
    waiting: readonly TimeWaitlistEntryRecord[]
  ): Promise<ReadonlySet<string>> {
    try {
      return await store.findAlreadyBooked(venueId, serviceDate, waiting);
    } catch (err) {
      serviceLog().warn(
        { err, venueId, serviceDate },
        "time-waitlist could not check who has booked"
      );
      return new Set();
    }
  }

  /**
   * Re-runs the full availability pipeline for the entries waiting for one of the freed times,
   * longest-waiting first, each at the exact time it asked for. A guest who booked the table they
   * were offered is passed over for the times they joined before, and keeps their place (#14922). Offers ONLY the first whose
   * pipeline run returns `available`, sends SMS, and schedules a 30-min expiry job. No hold is
   * created until the guest opens the claim link.
   */
  async function offerFirstWaiting(
    venueId: string,
    serviceDate: string,
    freedMinutes: (timezone: string) => (minute: number) => boolean,
    now: Date,
    exceptEntryId?: string
  ): Promise<{ offered: TimeWaitlistEntryRecord | null }> {
    // Most freed times have nobody waiting: find out before loading the day's availability.
    const waitingToday = await store.findWaitingForDate(venueId, serviceDate);
    if (waitingToday.length === 0) return { offered: null };

    const loaded = await loadSnapshot(venueId, serviceDate, now);
    if (!loaded) return { offered: null };

    const today = localDateTimeOf(now, loaded.snapshot.timezone).date;
    if (serviceDate < today) {
      await store.expirePastDates(venueId, today);
      return { offered: null };
    }

    const timezone = loaded.snapshotV2 ? loaded.snapshotV2.timezone : loaded.snapshot.timezone;
    const isFreed = freedMinutes(timezone);
    const waitingForFreed = waitingToday.filter((entry) => {
      const minute = parseRequestedTimeMinute(entry.requestedTime);
      return minute !== null && isFreed(minute);
    });
    if (waitingForFreed.length === 0) return { offered: null };
    const booked = await alreadyBooked(venueId, serviceDate, waitingForFreed);
    const waiting = waitingForFreed.filter((entry) => !booked.has(entry.id));

    const onOffer = new Map<string, boolean>();
    for (const time of new Set(waiting.map((entry) => entry.requestedTime))) {
      onOffer.set(time, await isOnOffer(venueId, serviceDate, time, now));
    }

    const window = (({ earliest, latestLocalDate }) => ({ earliest, latestLocalDate }))(
      bookingWindow(loaded.venueSettings, now, timezone)
    );

    for (const candidate of waiting) {
      if (candidate.id === exceptEntryId || onOffer.get(candidate.requestedTime)) continue;
      const minute = parseRequestedTimeMinute(candidate.requestedTime);
      const start = minute === null ? null : serviceDayInstant(serviceDate, minute, timezone);
      if (!start) continue;
      const pipeline = loaded.snapshotV2
        ? runPipelineV2(
            loaded.snapshotV2,
            { start, partySize: candidate.partySize, channel: "online" },
            now,
            { window }
          )
        : runPipeline(
            loaded.snapshot,
            { start, partySize: candidate.partySize, channel: "online" },
            now,
            { window }
          );
      if (pipeline.outcome !== "available") continue;

      const claimToken = randomBytes(24).toString("base64url");
      const offerExpiresAt = new Date(now.getTime() + TIME_WAITLIST_CLAIM_WINDOW_MS);
      let offered: TimeWaitlistEntryRecord | null;
      try {
        offered = await store.markOffered(candidate.id, claimToken, offerExpiresAt);
      } catch (err) {
        // Another concurrent caller already won the partial unique index for this slot.
        if (!isUniqueViolation(err)) throw err;
        onOffer.set(candidate.requestedTime, true);
        continue;
      }
      if (!offered) continue;

      try {
        await notifyOffer({
          id: offered.id,
          venueId,
          venueName: loaded.venueName,
          venueSlug: loaded.venueSlug,
          guestPhone: offered.guestPhone,
          ...(offered.locale ? { locale: offered.locale } : {}),
          guestName: offered.guestName,
          serviceDate: offered.serviceDate,
          requestedTime: offered.requestedTime,
          partySize: offered.partySize,
          claimToken,
          offerExpiresAt,
        });
      } catch (err) {
        serviceLog().error(
          { err, venueId, timeWaitlistEntryId: offered.id },
          "time-waitlist offer SMS failed"
        );
        // The guest never heard: they keep their place and the next one is offered now.
        if (await undoUndeliveredOffer(venueId, offered.id, claimToken)) continue;
      }

      try {
        await scheduleExpiry({
          timeWaitlistEntryId: offered.id,
          venueId,
          delayMs: TIME_WAITLIST_CLAIM_WINDOW_MS,
          jobId: expiryJobId(offered.id, claimToken),
        });
      } catch (err) {
        serviceLog().warn(
          { err, venueId, timeWaitlistEntryId: offered.id },
          "time-waitlist expiry job not scheduled"
        );
      }

      return { offered };
    }

    return { offered: null };
  }

  /** Offers one exact time to the guests waiting for it. */
  async function processFreedTime(
    venueId: string,
    serviceDate: string,
    requestedTime: string,
    now: Date = new Date()
  ): Promise<{ offered: TimeWaitlistEntryRecord | null }> {
    const freed = parseRequestedTimeMinute(requestedTime);
    if (freed === null) return { offered: null };
    return offerFirstWaiting(venueId, serviceDate, () => (minute) => minute === freed, now);
  }

  /**
   * Passes on an offer that came to nothing. The booking whose table it was can have opened other
   * times too (#14417), and nobody else looks at those again. The offer no longer knows that
   * booking, so everyone waiting that day is checked (#14893), and the pipeline decides.
   */
  async function passOnOffer(
    { venueId, serviceDate }: TimeWaitlistEntryRecord,
    now: Date,
    /** Someone just told the table is gone: they are not offered it again in the same breath. */
    exceptEntryId?: string
  ): Promise<{ offered: TimeWaitlistEntryRecord | null }> {
    return offerFirstWaiting(venueId, serviceDate, () => () => true, now, exceptEntryId);
  }

  /**
   * A booking that goes can open other times than its own: a cancelled 6:45 may make 7:00
   * bookable (#14417). Checks every waiting time the booking could have been in the way
   * of. A larger party may stay longer than the booking did, so times up to {@link LONG_VISIT_MIN}
   * before it count. That only picks whom to check: the pipeline decides, with the venue's real
   * durations.
   */
  async function onBookingFreed(
    venueId: string,
    booking: { startTime: Date; endTime: Date; serviceDate: string },
    now: Date = new Date()
  ): Promise<{ offered: TimeWaitlistEntryRecord | null }> {
    const { startTime, endTime, serviceDate } = booking;
    const length = (endTime.getTime() - startTime.getTime()) / 60_000;
    return offerFirstWaiting(
      venueId,
      serviceDate,
      (timezone) => {
        const local = localDateTimeOf(startTime, timezone);
        // Past midnight still belongs to the evening before (ADR-029).
        const start = local.minute + (local.date > serviceDate ? 24 * 60 : 0);
        return (minute) =>
          minute > start - Math.max(length, LONG_VISIT_MIN) && minute < start + length;
      },
      now
    );
  }

  /**
   * Translates a freed booking/hold instant into the venue's local `(serviceDate, HH:mm)`
   * and triggers {@link processFreedTime}. Honors the stored `serviceDate` (ADR-029) so
   * past-midnight seatings belonging to `serviceDate` are never misattributed to the next
   * calendar day.
   */
  async function onInstantFreed(
    venueId: string,
    startTime: Date,
    serviceDate?: string,
    now: Date = new Date()
  ): Promise<{ offered: TimeWaitlistEntryRecord | null }> {
    const venue = await prisma.venue.findUnique({
      where: { id: venueId },
      select: { ianaTimezone: true },
    });
    if (!venue) return { offered: null };
    const local = localDateTimeOf(startTime, venue.ianaTimezone);
    // Past-midnight seatings belong to `serviceDate` (ADR-029) with minute >= 1440,
    // which time-based waitlist excludes from same-day HH:mm queues.
    if (serviceDate && serviceDate !== local.date) {
      return { offered: null };
    }
    const requestedTime = formatMinuteHHMM(local.minute);
    return processFreedTime(venueId, serviceDate ?? local.date, requestedTime, now);
  }

  async function handleOfferExpiry(
    venueId: string,
    entryId: string,
    now: Date = new Date()
  ): Promise<{ expired: TimeWaitlistEntryRecord | null; offered: TimeWaitlistEntryRecord | null }> {
    const existing = await store.findById(entryId);
    if (!existing || existing.venueId !== venueId || existing.status !== "OFFERED") {
      return { expired: null, offered: null };
    }
    if (existing.offerExpiresAt && existing.offerExpiresAt > now) {
      return { expired: null, offered: null };
    }
    const expired = await store.markExpired(entryId);
    if (!expired) return { expired: null, offered: null };

    const { offered } = await passOnOffer(expired, now);
    return { expired, offered };
  }

  async function expirePastDateEntries(venueId: string, now: Date = new Date()): Promise<number> {
    const todayProbe = now.toISOString().slice(0, 10);
    const loaded = await loadSnapshot(venueId, todayProbe, now);
    if (!loaded) return 0;
    const today = localDateTimeOf(now, loaded.snapshot.timezone).date;
    return store.expirePastDates(venueId, today);
  }

  async function getById(
    venueId: string,
    entryId: string,
    now: Date = new Date()
  ): Promise<TimeWaitlistEntryRecord | null> {
    const entry = await store.findById(entryId);
    if (!entry || entry.venueId !== venueId) return null;

    const loaded = await loadSnapshot(venueId, entry.serviceDate, now);
    if (loaded) {
      const today = localDateTimeOf(now, loaded.snapshot.timezone).date;
      if ((entry.status === "WAITING" || entry.status === "OFFERED") && entry.serviceDate < today) {
        await store.expirePastDates(venueId, today);
        return (await store.findById(entryId)) ?? { ...entry, status: "EXPIRED" };
      }
    }

    if (entry.status === "OFFERED" && entry.offerExpiresAt && entry.offerExpiresAt <= now) {
      const { expired } = await handleOfferExpiry(venueId, entry.id, now);
      return expired ?? { ...entry, status: "EXPIRED" };
    }

    return entry;
  }

  async function leave(
    venueId: string,
    entryId: string,
    now: Date = new Date()
  ): Promise<TimeWaitlistEntryRecord | null> {
    const existing = await store.findById(entryId);
    if (!existing || existing.venueId !== venueId) return null;

    const cancelled = await store.markCancelled(entryId);
    if (!cancelled) return null;

    if (cancelled.previousStatus === "OFFERED") {
      await passOnOffer(cancelled.entry, now);
    }

    return cancelled.entry;
  }

  async function claimOffer(
    venueId: string,
    claimToken: string,
    now: Date = new Date()
  ): Promise<ClaimTimeWaitlistResult> {
    const entry = await store.findByClaimToken(claimToken);
    if (!entry || entry.venueId !== venueId) {
      return { ok: false, reason: "not_found" };
    }

    if (entry.status === "EXPIRED") {
      return { ok: false, reason: "offer_expired" };
    }
    if (entry.status === "WAITING") {
      // Their offered table went to someone else, and they opened the same link again.
      return { ok: false, reason: "no_longer_available", keptPlace: true };
    }
    if (entry.status === "CLAIMED") {
      return { ok: false, reason: "already_claimed" };
    }
    if (entry.status !== "OFFERED") {
      return { ok: false, reason: "not_offered" };
    }
    if (entry.offerExpiresAt && entry.offerExpiresAt <= now) {
      await handleOfferExpiry(venueId, entry.id, now);
      return { ok: false, reason: "offer_expired" };
    }

    /**
     * The guest goes back to their place in line, and a later guest who still fits is offered
     * their time now, not when this offer would have run out.
     */
    const tableGone = async (code?: ReasonCode): Promise<ClaimTimeWaitlistResult> => {
      const keptPlace = await store.returnToLine(entry.id, claimToken);
      if (keptPlace) {
        await passOnOffer(entry, now, entry.id);
      }
      return { ok: false, reason: "no_longer_available", ...(code ? { code } : {}), keptPlace };
    };

    const loaded = await loadSnapshot(venueId, entry.serviceDate, now);
    if (!loaded) return { ok: false, reason: "no_longer_available" };

    const minute = parseRequestedTimeMinute(entry.requestedTime);
    if (minute === null) return { ok: false, reason: "no_longer_available" };
    const timezone = loaded.snapshotV2 ? loaded.snapshotV2.timezone : loaded.snapshot.timezone;
    const start = serviceDayInstant(entry.serviceDate, minute, timezone);
    if (!start) return { ok: false, reason: "no_longer_available" };

    const window = (({ earliest, latestLocalDate }) => ({ earliest, latestLocalDate }))(
      bookingWindow(loaded.venueSettings, now, timezone)
    );
    const pipeline = loaded.snapshotV2
      ? runPipelineV2(
          loaded.snapshotV2,
          { start, partySize: entry.partySize, channel: "online" },
          now,
          { window }
        )
      : runPipeline(
          loaded.snapshot,
          { start, partySize: entry.partySize, channel: "online" },
          now,
          { window }
        );
    if (pipeline.outcome !== "available") {
      return tableGone(pipeline.code);
    }

    const sessionId = randomUUID();
    const holdResult = await createHold(
      {
        venueId,
        date: entry.serviceDate,
        time: start.toISOString(),
        partySize: entry.partySize,
      },
      sessionId
    );
    if (!holdResult.success) {
      return tableGone();
    }

    const rollbackHold = async (msg: string) => {
      if (!releaseHold) return;
      await releaseHold(holdResult.hold.id, sessionId).catch((releaseErr) => {
        serviceLog().warn(
          {
            err: releaseErr,
            venueId,
            holdId: holdResult.hold.id,
            timeWaitlistEntryId: entry.id,
          },
          msg
        );
      });
    };

    let claimed: TimeWaitlistEntryRecord | null;
    try {
      claimed = await store.markClaimed(entry.id, claimToken, sessionId);
    } catch (err) {
      await rollbackHold("failed to release hold after time-waitlist claim error");
      throw err;
    }
    if (!claimed) {
      await rollbackHold("failed to release hold after time-waitlist claim race");
      return { ok: false, reason: "not_offered" };
    }

    await watchHold?.(holdResult.hold);
    return { ok: true, hold: holdResult.hold, sessionId, entry: claimed };
  }

  async function listForVenue(
    venueId: string,
    options: { serviceDate?: string } = {},
    now: Date = new Date()
  ): Promise<TimeWaitlistEntryRecord[]> {
    await expirePastDateEntries(venueId, now);
    return store.listForVenue(venueId, options.serviceDate);
  }

  return {
    checkEligibility,
    join,
    processFreedTime,
    onInstantFreed,
    onBookingFreed,
    handleOfferExpiry,
    expirePastDateEntries,
    getById,
    leave,
    claimOffer,
    listForVenue,
  };
}

export type TimeWaitlistService = ReturnType<typeof createTimeWaitlistService>;

export interface DefaultTimeWaitlistServiceWiring {
  notifyOffer: (input: TimeWaitlistOfferNotification) => Promise<void>;
  scheduleExpiry: (input: {
    timeWaitlistEntryId: string;
    venueId: string;
    delayMs: number;
    jobId: string;
  }) => Promise<void>;
  watchHold?: TimeWaitlistServiceDeps["watchHold"];
}

export function createDefaultTimeWaitlistService(
  wiring: DefaultTimeWaitlistServiceWiring
): TimeWaitlistService {
  return createTimeWaitlistService({
    store: createPrismaTimeWaitlistStore(),
    async loadSnapshot(venueId, serviceDate, now) {
      try {
        const [loaded, venue] = await Promise.all([
          loadAvailabilitySnapshot(venueId, addDays(serviceDate, -1), serviceDate, now),
          prisma.venue.findUnique({
            where: { id: venueId },
            select: { name: true, slug: true },
          }),
        ]);
        if (!venue) return null;
        return {
          snapshot: loaded.snapshot,
          ...(loaded.snapshotV2 ? { snapshotV2: loaded.snapshotV2 } : {}),
          venueSettings: loaded.venueSettings,
          venueName: venue.name,
          venueSlug: venue.slug,
        };
      } catch (err) {
        if (err instanceof VenueNotFoundError) return null;
        throw err;
      }
    },
    notifyOffer: wiring.notifyOffer,
    scheduleExpiry: wiring.scheduleExpiry,
    watchHold: wiring.watchHold,
    createHold: (input, sessionId) => holdService.create(input, sessionId),
    releaseHold: (holdId, sessionId) => holdService.release(holdId, sessionId),
  });
}
