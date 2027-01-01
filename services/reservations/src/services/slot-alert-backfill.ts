import { createHash, randomBytes, randomUUID } from "node:crypto";
import { addDays, localDateTimeOf, runPipeline, runPipelineV2 } from "@mbe/availability";
import {
  resolveGuestNoticeLocale,
  tableMaxCovers,
  toDateString,
  type CreateSlotAlertBody,
  type GuestNoticeLocale,
  type Reservation,
  type ReservationHold,
  type SlotAlertStatus,
} from "@mbe/types";
import { JOB_TYPES } from "../jobs/job-types.js";
import { prisma } from "./database.js";
import { loadAvailabilitySnapshot } from "./availability-snapshot.js";
import { availabilityService } from "./availability.js";
import { holdService, type CreateHoldResult } from "./hold.js";
import { releaseExpiringHolds } from "./hold-expiry.js";
import { secureCompareHex } from "../lib/secure-compare.js";
import { bookingCatalog } from "../notifications/booking-catalogs/index.js";
import { closureCatalog } from "../notifications/closure-catalogs/index.js";
import { guestSms } from "../notifications/closure-content.js";
import { longDate } from "../notifications/venue-time.js";
import { serviceLog } from "./service-log.js";
import { bookingWindow } from "./slot-rules.js";
import { LONG_VISIT_MIN } from "./time-waitlist.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { generateSlotAlertManageToken, hashSlotAlertManageToken } from "./waitlist-status-token.js";
import { sameEmail } from "./email-match.js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { getPhoneCountry } from "./venue-phone-country.js";
import { buildSlotAlertClaimUrl } from "../notifications/manage-url.js";
import { escapeHtml } from "../notifications/sanitize.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { SmsPort } from "../notifications/sms-port.js";

/** Pre-held claim window granted to a notified cancellation-backfill subscriber (15 minutes). */
export const SLOT_ALERT_HOLD_DURATION_MINUTES = 15;

/** Longest the sends wait for the job queue, which queues commands while Redis is down. */
const SCHEDULE_EXPIRY_WAIT_MS = 2_000;

export interface SlotAlertExpiryRequest {
  alertId: string;
  venueId: string;
  claimToken: string;
  delayMs: number;
  /** Set when a still-live hold is rescheduled. */
  rescheduledAt?: Date;
}

/**
 * One job id per offer, so a job left by an undone offer cannot swallow the next one, and one per
 * reschedule, because both schedulers ignore the running job's own id. The claim token is
 * digested because the worker logs job ids.
 */
export function slotAlertExpiryJobId(
  alertId: string,
  claimToken: string,
  rescheduledAt?: Date
): string {
  const offer = createHash("sha256").update(claimToken).digest("hex").slice(0, 16);
  const offerId = `${JOB_TYPES.SLOT_ALERT_EXPIRY}_${alertId}_${offer}`;
  return rescheduledAt ? `${offerId}_${rescheduledAt.getTime()}` : offerId;
}

export interface SlotAlertRecord {
  id: string;
  venueId: string;
  date: string;
  windowStartMin: number;
  windowEndMin: number;
  partySize: number;
  guestName: string;
  guestPhone: string | null;
  guestEmail: string | null;
  status: SlotAlertStatus;
  claimToken: string | null;
  holdId: string | null;
  offeredStartTime: Date | null;
  offeredTableId: string | null;
  notifiedAt: Date | null;
  expiresAt: Date | null;
  notificationConsentAt?: Date | null;
  declinedAt?: Date | null;
  manageTokenHash?: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface FreedSlotMatchInput {
  date: string;
  /** Venue-local minute since the service date's midnight; 1440+ for after-midnight times. */
  slotMin: number;
  /** Largest party the freed table takes (or cancelled reservation party size fallback). */
  capacity: number;
}

/**
 * Pure predicate: true when a `WAITING` alert matches a freed slot's date,
 * capacity (`partySize <= capacity`), and inclusive time window
 * (`windowStartMin <= slotMin <= windowEndMin`).
 */
export function matchesSlotAlert(
  alert: Pick<SlotAlertRecord, "status" | "date" | "partySize" | "windowStartMin" | "windowEndMin">,
  slot: FreedSlotMatchInput
): boolean {
  if (alert.status !== "WAITING") return false;
  if (alert.date !== slot.date) return false;
  if (alert.partySize > slot.capacity) return false;
  // After-midnight times of the service (`slotMin` past 1440) fall in no clock window
  // except one that runs to the end of the day (#14638).
  if (slot.slotMin >= 1440) return alert.windowEndMin >= 1440;
  return alert.windowStartMin <= slot.slotMin && slot.slotMin <= alert.windowEndMin;
}

/**
 * Earliest service date still live on `venueToday`: yesterday's service runs past
 * midnight, so its alerts stay open until the next local day (#14638).
 */
function serviceCutoff(venueToday: string): string {
  return addDays(venueToday, -1);
}

/** Formats minutes since midnight (e.g. `1140`) as the guest's language writes it (`"7:00 PM"`). */
export function formatMinutesLabel(minutes: number, locale: GuestNoticeLocale = "en-US"): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  return closureCatalog(locale).clock(Math.floor(normalized / 60), normalized % 60);
}

export interface CreateSlotAlertStoreInput {
  venueId: string;
  date: string;
  windowStartMin: number;
  windowEndMin: number;
  partySize: number;
  guestName: string;
  guestPhone: string | null;
  guestEmail: string | null;
  notificationConsentAt?: Date | null;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface SlotAlertStore {
  findDuplicateWaiting(
    venueId: string,
    input: CreateSlotAlertStoreInput
  ): Promise<SlotAlertRecord | null>;
  create(data: CreateSlotAlertStoreInput): Promise<SlotAlertRecord>;
  setManageTokenHash?(id: string, manageTokenHash: string): Promise<void>;
  findById(id: string): Promise<SlotAlertRecord | null>;
  findWaitingForDate(venueId: string, date: string): Promise<SlotAlertRecord[]>;
  findByClaimToken(claimToken: string): Promise<SlotAlertRecord | null>;
  markNotified(
    id: string,
    data: {
      claimToken: string;
      holdId: string;
      offeredStartTime: Date;
      offeredTableId: string;
      notifiedAt: Date;
      expiresAt: Date;
    }
  ): Promise<SlotAlertRecord | null>;
  /** CAS back to `WAITING`; false when this offer is no longer the current one. */
  revertNotified(id: string, claimToken: string): Promise<boolean>;
  markClaimed?(id: string): Promise<SlotAlertRecord | null>;
  markClaimedByHoldId(venueId: string, holdId: string): Promise<number>;
  markCancelled?(
    id: string,
    data: { expectedStatuses: SlotAlertStatus[]; declinedAt?: Date }
  ): Promise<{ alert: SlotAlertRecord; previousStatus: SlotAlertStatus } | null>;
  markExpired(id: string): Promise<SlotAlertRecord | null>;
  expirePastDates?(venueId: string, todayDate: string): Promise<number>;
  suppressWaitingForGuest?(
    venueId: string,
    date: string,
    input: { excludeAlertId: string; guestEmail: string | null; guestPhone: string | null }
  ): Promise<number>;
  findExpiredNotified(venueId: string, now: Date): Promise<SlotAlertRecord[]>;
}

export interface SlotAlertVenueInfo {
  id: string;
  name: string;
  slug: string;
  ianaTimezone: string;
}

export interface PeekedHoldSlot {
  id: string;
  venueId: string;
  tableId: string;
  date: string;
  startTime: string;
  partySize: number;
  sessionId: string;
  expiresAt?: Date;
}

export interface SlotAlertNotificationPayload {
  alert: SlotAlertRecord;
  venue: SlotAlertVenueInfo;
  slotDate: string;
  slotTimeLabel: string;
  claimUrl: string;
  expiresAt: Date;
}

/** A bookable time of the day, with the tables that can take the party then. */
export interface OpenTime {
  time: string;
  tableIds: string[];
}

/** The instants a freed booking was in the way of, both ends left out. */
interface OpenedSpan {
  after: number;
  before: number;
}

/** An offer that came to nothing no longer knows whose booking it was, so it looks everywhere. */
const WHOLE_DAY: OpenedSpan = { after: -Infinity, before: Infinity };

export interface SlotAlertServiceDeps {
  store: SlotAlertStore;
  getVenue(venueId: string): Promise<SlotAlertVenueInfo | null>;
  /** The largest party the table takes, which can be more than its seats. */
  getTableMaxCovers(tableId: string): Promise<number | null>;
  createHold(
    input: {
      venueId: string;
      date: string;
      time: string;
      partySize: number;
      tableId?: string;
      holdDurationMinutes: number;
    },
    sessionId: string,
    options?: { waiveUpgradeFee?: boolean }
  ): Promise<CreateHoldResult>;
  /** The day's bookable times for a party; without it only the freed start time is offered. */
  listOpenTimes?: (venueId: string, date: string, partySize: number) => Promise<OpenTime[]>;
  getHoldById(holdId: string): Promise<ReservationHold | null>;
  peekHold(holdId: string): Promise<PeekedHoldSlot | null>;
  releaseHold(holdId: string, sessionId: string): Promise<boolean>;
  voidHoldDeposit?: (holdId: string, venueId: string) => Promise<boolean>;
  revalidateAvailability?: (input: {
    venueId: string;
    date: string;
    startTime: string;
    endTime: string;
    partySize: number;
    tableId: string;
    /** Required: without it a hold on joined tables is re-checked as one table and refused. */
    combinationId: string | null | undefined;
    holdId: string;
    now: Date;
  }) => Promise<boolean>;
  scheduleExpiry?: (input: SlotAlertExpiryRequest) => Promise<void>;
  /** Told of each claimed hold, so that its table moves on if the guest never books (#14291). */
  watchHold?: (hold: ReservationHold) => Promise<void>;
  sendEmail?: (input: { to: string; subject: string; html: string }) => Promise<void>;
  sendSms?: (input: { to: string; body: string }) => Promise<void>;
  claimBaseUrl?: string;
  generateClaimToken?: () => string;
  generateManageToken?: (alertId: string, venueId: string) => string;
  now?: () => Date;
}

export type CreateSlotAlertResult =
  | { ok: true; alert: SlotAlertRecord; deduplicated: boolean; manageToken?: string }
  | { ok: false; reason: "past_date" | "venue_not_found" };

export type BackfillSlotResult =
  | { matched: true; alert: SlotAlertRecord; hold: ReservationHold; claimUrl: string }
  | { matched: false };

export type ClaimSlotAlertResult =
  | { ok: true; alert: SlotAlertRecord; hold: ReservationHold }
  | { ok: false; reason: "not_found" | "expired" | "already_claimed" | "unavailable" };

export type SlotAlertManageResult =
  | { ok: true; alert: SlotAlertRecord; cascaded: boolean }
  | { ok: false; reason: "not_found" | "invalid_state" };

export interface HandleAlertExpiryResult {
  expired: boolean;
  cascaded: boolean;
}

export interface ExpireAndCascadeResult {
  expiredCount: number;
  cascadedCount: number;
}

function isRecordNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2025";
}

function normalizeEmail(email: string | undefined | null): string | null {
  const trimmed = email?.trim().toLowerCase();
  return trimmed ? trimmed : null;
}

/**
 * Normalizes a guest phone number by stripping formatting characters so
 * visually different formats (`"+1 (555) 234-5678"` vs `"+15552345678"`)
 * deduplicate identically while preserving a leading `+` for E.164 SMS delivery.
 */
function normalizePhone(phone: string | undefined | null): string | null {
  const trimmed = phone?.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

/**
 * Matches the waiting alerts a guest left for a date by email or phone. A phone is compared with the
 * venue's country, so one typed without a country code matches the same one typed with it.
 */
async function sameGuestThatDate(
  venueId: string,
  date: string,
  contact: { guestEmail: string | null; guestPhone: string | null }
) {
  const matches = contact.guestEmail ? [{ guestEmail: sameEmail(contact.guestEmail) }] : [];
  if (!contact.guestPhone) return matches;
  const country = await getPhoneCountry(prisma, venueId);
  const phone = normalizeGuestPhone(contact.guestPhone, country);
  const waiting = await prisma.slotAlert.findMany({
    where: { venueId, date, status: "WAITING", guestPhone: { not: null } },
    select: { id: true, guestPhone: true },
  });
  const ids = waiting
    .filter((row) => normalizeGuestPhone(row.guestPhone, country) === phone)
    .map((row) => row.id);
  return [...matches, { id: { in: ids } }];
}

export function createPrismaSlotAlertStore(): SlotAlertStore {
  return {
    async findDuplicateWaiting(venueId, input) {
      const contactOr = await sameGuestThatDate(venueId, input.date, input);
      if (contactOr.length === 0) return null;

      return prisma.slotAlert.findFirst({
        where: {
          venueId,
          date: input.date,
          windowStartMin: input.windowStartMin,
          windowEndMin: input.windowEndMin,
          partySize: input.partySize,
          status: "WAITING",
          OR: contactOr,
        },
        orderBy: { createdAt: "asc" },
      });
    },

    create(data) {
      return prisma.slotAlert.create({
        data: {
          venueId: data.venueId,
          date: data.date,
          windowStartMin: data.windowStartMin,
          windowEndMin: data.windowEndMin,
          partySize: data.partySize,
          guestName: data.guestName,
          guestPhone: data.guestPhone,
          guestEmail: data.guestEmail,
          ...(data.locale ? { locale: data.locale } : {}),
          notificationConsentAt: data.notificationConsentAt ?? null,
        },
      });
    },

    async setManageTokenHash(id, manageTokenHash) {
      await prisma.slotAlert.update({
        where: { id },
        data: { manageTokenHash },
      });
    },

    findById(id) {
      return prisma.slotAlert.findUnique({ where: { id } });
    },

    findWaitingForDate(venueId, date) {
      return prisma.slotAlert.findMany({
        where: { venueId, date, status: "WAITING" },
        orderBy: { createdAt: "asc" },
      });
    },

    findByClaimToken(claimToken) {
      return prisma.slotAlert.findUnique({ where: { claimToken } });
    },

    async markNotified(id, data) {
      try {
        return await prisma.slotAlert.update({
          where: { id, status: "WAITING" },
          data: {
            status: "NOTIFIED",
            claimToken: data.claimToken,
            holdId: data.holdId,
            offeredStartTime: data.offeredStartTime,
            offeredTableId: data.offeredTableId,
            notifiedAt: data.notifiedAt,
            expiresAt: data.expiresAt,
          },
        });
      } catch (err) {
        if (isRecordNotFound(err)) return null;
        throw err;
      }
    },

    async revertNotified(id, claimToken) {
      const result = await prisma.slotAlert.updateMany({
        where: { id, status: "NOTIFIED", claimToken },
        data: {
          status: "WAITING",
          claimToken: null,
          holdId: null,
          offeredStartTime: null,
          offeredTableId: null,
          notifiedAt: null,
          expiresAt: null,
        },
      });
      return result.count === 1;
    },

    async markClaimed(id) {
      try {
        return await prisma.slotAlert.update({
          where: { id, status: "NOTIFIED" },
          data: { status: "CLAIMED" },
        });
      } catch (err) {
        if (isRecordNotFound(err)) return null;
        throw err;
      }
    },

    async markClaimedByHoldId(venueId, holdId) {
      const notified = await prisma.slotAlert.findMany({
        where: { venueId, holdId, status: "NOTIFIED" },
        select: { id: true, venueId: true, date: true, guestEmail: true, guestPhone: true },
      });
      const result = await prisma.slotAlert.updateMany({
        where: { venueId, holdId, status: "NOTIFIED" },
        data: { status: "CLAIMED" },
      });
      for (const alert of notified) {
        const contactOr = await sameGuestThatDate(alert.venueId, alert.date, {
          guestEmail: normalizeEmail(alert.guestEmail),
          guestPhone: normalizePhone(alert.guestPhone),
        });
        if (contactOr.length === 0) continue;
        await prisma.slotAlert.updateMany({
          where: {
            venueId: alert.venueId,
            date: alert.date,
            status: "WAITING",
            id: { not: alert.id },
            OR: contactOr,
          },
          data: { status: "CANCELLED" },
        });
      }
      return result.count;
    },

    async markCancelled(id, data) {
      const existing = await prisma.slotAlert.findUnique({ where: { id } });
      if (!existing || !data.expectedStatuses.includes(existing.status)) return null;
      const updated = await prisma.slotAlert.updateMany({
        where: { id, status: { in: data.expectedStatuses } },
        data: {
          status: "CANCELLED",
          claimToken: null,
          ...(data.declinedAt ? { declinedAt: data.declinedAt } : {}),
        },
      });
      if (updated.count !== 1) return null;
      const refreshed = await prisma.slotAlert.findUnique({ where: { id } });
      return refreshed ? { alert: refreshed, previousStatus: existing.status } : null;
    },

    async markExpired(id) {
      try {
        return await prisma.slotAlert.update({
          where: { id, status: "NOTIFIED" },
          data: { status: "EXPIRED" },
        });
      } catch (err) {
        if (isRecordNotFound(err)) return null;
        throw err;
      }
    },

    async expirePastDates(venueId, todayDate) {
      const result = await prisma.slotAlert.updateMany({
        where: { venueId, status: "WAITING", date: { lt: todayDate } },
        data: { status: "EXPIRED" },
      });
      return result.count;
    },

    async suppressWaitingForGuest(venueId, date, input) {
      const contactOr = await sameGuestThatDate(venueId, date, input);
      if (contactOr.length === 0) return 0;

      const result = await prisma.slotAlert.updateMany({
        where: {
          venueId,
          date,
          status: "WAITING",
          id: { not: input.excludeAlertId },
          OR: contactOr,
        },
        data: { status: "CANCELLED" },
      });
      return result.count;
    },

    findExpiredNotified(venueId, now) {
      return prisma.slotAlert.findMany({
        where: {
          venueId,
          status: "NOTIFIED",
          expiresAt: { lte: now },
        },
        orderBy: { expiresAt: "asc" },
      });
    },
  };
}

function buildEmailHtml(payload: SlotAlertNotificationPayload): string {
  const locale = resolveGuestNoticeLocale(payload.alert.locale);
  const copy = bookingCatalog(locale).slotAlert;
  const opened = copy.opened({
    venue: escapeHtml(payload.venue.name),
    date: escapeHtml(longDate(payload.slotDate, locale)),
    time: escapeHtml(payload.slotTimeLabel),
    party: payload.alert.partySize,
  });

  return [
    `<p>${copy.hello(escapeHtml(payload.alert.guestName))}</p>`,
    `<p>${opened}</p>`,
    `<p>${copy.held(SLOT_ALERT_HOLD_DURATION_MINUTES)}</p>`,
    `<p><a href="${escapeHtml(payload.claimUrl)}">${copy.claim}</a></p>`,
  ].join("");
}

function buildSmsBody(payload: SlotAlertNotificationPayload): string {
  const locale = resolveGuestNoticeLocale(payload.alert.locale);
  const body = bookingCatalog(locale).slotAlert.sms({
    venue: payload.venue.name,
    party: payload.alert.partySize,
    date: longDate(payload.slotDate, locale),
    time: payload.slotTimeLabel,
    minutes: SLOT_ALERT_HOLD_DURATION_MINUTES,
    url: payload.claimUrl,
  });
  return guestSms(body, locale);
}

export function createSlotAlertService(deps: SlotAlertServiceDeps) {
  const {
    store,
    getVenue,
    getTableMaxCovers,
    createHold,
    listOpenTimes,
    getHoldById,
    peekHold,
    releaseHold,
    voidHoldDeposit = async () => true,
    revalidateAvailability,
    scheduleExpiry,
    watchHold,
    sendEmail,
    sendSms,
    claimBaseUrl = "",
    generateClaimToken = () => randomBytes(24).toString("base64url"),
    generateManageToken = generateSlotAlertManageToken,
    now = () => new Date(),
  } = deps;

  /** Resolves true when at least one channel accepted the offer. */
  async function dispatchNotification(payload: SlotAlertNotificationPayload): Promise<boolean> {
    let delivered = false;
    if (payload.alert.guestEmail && sendEmail) {
      try {
        await sendEmail({
          to: payload.alert.guestEmail,
          subject: bookingCatalog(resolveGuestNoticeLocale(payload.alert.locale)).slotAlert.subject(
            payload.venue.name
          ),
          html: buildEmailHtml(payload),
        });
        delivered = true;
      } catch (err) {
        serviceLog().warn(
          { err, alertId: payload.alert.id, venueId: payload.venue.id },
          "slot-alert backfill email dispatch failed"
        );
      }
    }

    if (payload.alert.guestPhone && sendSms) {
      try {
        await sendSms({
          to: payload.alert.guestPhone,
          body: buildSmsBody(payload),
        });
        delivered = true;
      } catch (err) {
        serviceLog().warn(
          { err, alertId: payload.alert.id, venueId: payload.venue.id },
          "slot-alert backfill SMS dispatch failed"
        );
      }
    }
    return delivered;
  }

  /** Voids any deposit, then deletes the hold. */
  async function releaseHeldSlot(
    venueId: string,
    alertId: string,
    holdSlot: PeekedHoldSlot,
    voidFailureMessage: string
  ): Promise<void> {
    let depositReleased = false;
    try {
      depositReleased = await voidHoldDeposit(holdSlot.id, venueId);
    } catch (err) {
      serviceLog().warn({ err, alertId, holdId: holdSlot.id, venueId }, voidFailureMessage);
    }
    // Only delete the hold row once its deposit (if any) is voided: a deposit is visible
    // to its venue under RLS only through its hold row, so keeping an expired hold lets
    // cleanupExpired() retry instead of stranding an authorised Stripe intent (ADR-040).
    if (depositReleased) {
      await releaseHold(holdSlot.id, holdSlot.sessionId).catch(() => false);
    }
  }

  /**
   * Takes back an offer nobody heard about. False leaves the offer to whoever owns it
   * now (or to its expiry job, when the revert write itself fails).
   */
  async function undoUndeliveredOffer(
    venueId: string,
    alertId: string,
    claimToken: string,
    holdId: string
  ): Promise<boolean> {
    try {
      if (!(await store.revertNotified(alertId, claimToken))) return false;
    } catch (err) {
      serviceLog().warn({ err, alertId, venueId }, "could not undo undelivered slot-alert offer");
      return false;
    }
    try {
      const holdSlot = await peekHold(holdId);
      if (holdSlot) {
        await releaseHeldSlot(
          venueId,
          alertId,
          holdSlot,
          "could not release deposit of undelivered slot-alert hold"
        );
      }
    } catch (err) {
      // The hold lapses on its own; the next candidate must still be tried.
      serviceLog().warn({ err, alertId, holdId, venueId }, "could not release undelivered hold");
    }
    return true;
  }

  /** Never rejects or stalls: an offer still goes out when the job queue is unreachable. */
  async function scheduleOfferExpiry(input: SlotAlertExpiryRequest): Promise<void> {
    if (!scheduleExpiry) return;
    const context = { alertId: input.alertId, venueId: input.venueId };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("job queue did not answer")),
        SCHEDULE_EXPIRY_WAIT_MS
      );
    });
    try {
      await Promise.race([scheduleExpiry(input), timeout]);
    } catch (err) {
      serviceLog().warn({ err, ...context }, "slot-alert expiry job not scheduled");
    } finally {
      clearTimeout(timer);
    }
  }

  async function createAlert(
    venueId: string,
    input: CreateSlotAlertBody,
    currentNow: Date = now()
  ): Promise<CreateSlotAlertResult> {
    const venue = await getVenue(venueId);
    if (!venue) return { ok: false, reason: "venue_not_found" };

    const venueToday = localDateTimeOf(currentNow, venue.ianaTimezone).date;
    if (input.date < venueToday) {
      return { ok: false, reason: "past_date" };
    }

    const normalized: CreateSlotAlertStoreInput = {
      venueId,
      date: input.date,
      windowStartMin: input.windowStartMin,
      windowEndMin: input.windowEndMin,
      partySize: input.partySize,
      guestName: input.guestName.trim(),
      guestEmail: normalizeEmail(input.guestEmail),
      guestPhone: normalizePhone(input.guestPhone),
      ...(input.locale ? { locale: resolveGuestNoticeLocale(input.locale) } : {}),
      notificationConsentAt: input.notificationConsentAt
        ? new Date(input.notificationConsentAt)
        : currentNow,
    };

    const existing = await store.findDuplicateWaiting(venueId, normalized);
    if (existing) {
      return { ok: true, alert: existing, deduplicated: true };
    }

    const alert = await store.create(normalized);
    const manageToken = generateManageToken(alert.id, venueId);
    const manageTokenHash = hashSlotAlertManageToken(manageToken);
    if (store.setManageTokenHash) {
      await store.setManageTokenHash(alert.id, manageTokenHash);
    }
    return {
      ok: true,
      alert: { ...alert, manageTokenHash },
      deduplicated: false,
      manageToken,
    };
  }

  /** An offer the guest cannot receive would only lock the table for the claim window. */
  function hasDeliverableChannel(alert: SlotAlertRecord): boolean {
    if (sendEmail && normalizeEmail(alert.guestEmail)) return true;
    return Boolean(sendSms && normalizePhone(alert.guestPhone));
  }

  async function tryHoldForCandidate(
    input: { venueId: string; date: string; startTime: string; tableId?: string },
    partySize: number,
    sessionId: string
  ): Promise<ReservationHold | null> {
    if (input.tableId) {
      // Backfill holds are system-assigned; waive any table upgrade fee so claiming
      // a cancelled priced table never triggers an unchosen upgrade charge (#12877).
      const preferred = await createHold(
        {
          venueId: input.venueId,
          date: input.date,
          time: input.startTime,
          partySize,
          tableId: input.tableId,
          holdDurationMinutes: SLOT_ALERT_HOLD_DURATION_MINUTES,
        },
        sessionId,
        { waiveUpgradeFee: true }
      );
      if (preferred.success) return preferred.hold;
    }

    const fallback = await createHold(
      {
        venueId: input.venueId,
        date: input.date,
        time: input.startTime,
        partySize,
        holdDurationMinutes: SLOT_ALERT_HOLD_DURATION_MINUTES,
      },
      sessionId,
      { waiveUpgradeFee: true }
    );
    return fallback.success ? fallback.hold : null;
  }

  /** The day's times between two instants, both left out, at which the freed table takes the party. */
  async function timesTheTableOpened(
    slot: { venueId: string; date: string; tableId?: string },
    partySize: number,
    between: OpenedSpan
  ): Promise<string[]> {
    if (!listOpenTimes || !slot.tableId) return [];
    const { tableId } = slot;
    try {
      const open = await listOpenTimes(slot.venueId, slot.date, partySize);
      return open
        .filter(({ time, tableIds }) => {
          const start = Date.parse(time);
          return start > between.after && start < between.before && tableIds.includes(tableId);
        })
        .map(({ time }) => time);
    } catch (err) {
      // The freed start time can still be offered.
      serviceLog().warn(
        { err, venueId: slot.venueId, date: slot.date },
        "could not read the times a freed table opened"
      );
      return [];
    }
  }

  /**
   * Offers a freed table to the guest who has waited longest for it. With `opened`, guests whose
   * window leaves out `startTime` are checked too, for the other times the table opened (#14894).
   */
  async function backfillSlot(
    input: {
      venueId: string;
      date: string;
      startTime: string;
      opened?: OpenedSpan;
      tableId?: string;
      capacity: number;
    },
    currentNow: Date = now()
  ): Promise<BackfillSlotResult> {
    const startInstant = new Date(input.startTime);
    if (Number.isNaN(startInstant.getTime())) return { matched: false };
    const { opened } = input;
    // Once the start has passed, only the later times the table opened are left to offer.
    const startIsAhead = startInstant > currentNow;
    if (!startIsAhead && !(opened && opened.before > currentNow.getTime())) {
      return { matched: false };
    }

    const venue = await getVenue(input.venueId);
    if (!venue) return { matched: false };

    const venueToday = localDateTimeOf(currentNow, venue.ianaTimezone).date;
    if (store.expirePastDates) {
      await store.expirePastDates(input.venueId, serviceCutoff(venueToday));
    }
    if (input.date < serviceCutoff(venueToday)) {
      return { matched: false };
    }

    // ADR-029: past-midnight seatings belong to input.date while carrying the next local
    // calendar date. They count as minutes past 1440, so they never match a same-day
    // morning window (#14638).
    const serviceMinute = (instant: Date): number | null => {
      const { date, minute } = localDateTimeOf(instant, venue.ianaTimezone);
      if (date <= input.date) return minute;
      return date === addDays(input.date, 1) ? minute + 1440 : null;
    };
    const slotMin = serviceMinute(startInstant);
    if (slotMin === null) return { matched: false };
    const waiting = await store.findWaitingForDate(input.venueId, input.date);
    if (waiting.length === 0) return { matched: false };

    const wants = (alert: SlotAlertRecord, minute: number) =>
      matchesSlotAlert(alert, { date: input.date, slotMin: minute, capacity: input.capacity });
    const candidates = waiting
      .filter((alert) => (opened ? alert.partySize <= input.capacity : wants(alert, slotMin)))
      .filter(hasDeliverableChannel)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    if (candidates.length === 0) return { matched: false };

    const timesByPartySize = new Map<number, string[]>();
    /** The opened times the guest wants, earliest first. */
    const openedTimesFor = async (alert: SlotAlertRecord): Promise<string[]> => {
      if (!opened) return [];
      let times = timesByPartySize.get(alert.partySize);
      if (!times) {
        times = await timesTheTableOpened(input, alert.partySize, opened);
        timesByPartySize.set(alert.partySize, times);
      }
      return times.filter((time) => {
        const instant = new Date(time);
        const minute = serviceMinute(instant);
        return instant > currentNow && minute !== null && wants(alert, minute);
      });
    };
    /** Holds the freed time if the guest wants it and it can be held, else another they want. */
    const holdFor = async (alert: SlotAlertRecord, sessionId: string) => {
      if (startIsAhead && wants(alert, slotMin)) {
        const hold = await tryHoldForCandidate(input, alert.partySize, sessionId);
        if (hold) return { hold, offeredStart: startInstant };
      }
      for (const startTime of await openedTimesFor(alert)) {
        const hold = await tryHoldForCandidate({ ...input, startTime }, alert.partySize, sessionId);
        if (hold) return { hold, offeredStart: new Date(startTime) };
      }
      return null;
    };

    for (const candidate of candidates) {
      const sessionId = randomUUID();
      const held = await holdFor(candidate, sessionId);
      if (!held) continue;
      const { hold, offeredStart } = held;

      const claimToken = generateClaimToken();
      const expiresAt = new Date(hold.expiresAt);
      let notified: SlotAlertRecord | null;
      try {
        notified = await store.markNotified(candidate.id, {
          claimToken,
          holdId: hold.id,
          offeredStartTime: offeredStart,
          offeredTableId: hold.tableId,
          notifiedAt: currentNow,
          expiresAt,
        });
      } catch (err) {
        await releaseHold(hold.id, sessionId).catch(() => false);
        throw err;
      }

      if (!notified) {
        await releaseHold(hold.id, sessionId).catch(() => false);
        continue;
      }

      // Before the sends, so a process killed mid-send still leaves an expiry job behind.
      await scheduleOfferExpiry({
        alertId: notified.id,
        venueId: input.venueId,
        claimToken,
        delayMs: Math.max(0, expiresAt.getTime() - now().getTime()),
      });

      const local = localDateTimeOf(offeredStart, venue.ianaTimezone);
      const claimUrl = buildSlotAlertClaimUrl(claimBaseUrl, venue.slug, claimToken);
      const delivered = await dispatchNotification({
        alert: notified,
        venue,
        slotDate: local.date,
        slotTimeLabel: formatMinutesLabel(local.minute, resolveGuestNoticeLocale(notified.locale)),
        claimUrl,
        expiresAt,
      });
      if (
        !delivered &&
        (await undoUndeliveredOffer(input.venueId, notified.id, claimToken, hold.id))
      ) {
        continue;
      }

      return { matched: true, alert: notified, hold, claimUrl };
    }

    return { matched: false };
  }

  async function backfillCancelledReservation(
    /** A booking has an end time. Holds and time upgrades come without one: only their start counts. */
    reservation: Pick<Reservation, "venueId" | "date" | "startTime" | "tableId" | "partySize"> &
      Partial<Pick<Reservation, "endTime">>,
    currentNow: Date = now()
  ): Promise<BackfillSlotResult> {
    if (!reservation.venueId) return { matched: false };

    const tableMax = reservation.tableId ? await getTableMaxCovers(reservation.tableId) : null;
    const capacity = Math.max(tableMax ?? 0, reservation.partySize);

    return backfillSlot(
      {
        venueId: reservation.venueId,
        date: reservation.date,
        startTime: reservation.startTime,
        ...(reservation.endTime
          ? {
              opened: {
                // A party that comes earlier may stay longer than this one did.
                after: Date.parse(reservation.startTime) - LONG_VISIT_MIN * 60_000,
                before: Date.parse(reservation.endTime),
              },
            }
          : {}),
        tableId: reservation.tableId,
        capacity,
      },
      currentNow
    );
  }

  /**
   * Atomically expires a single overdue `NOTIFIED` alert, releases its hold if still
   * present, and immediately cascades to the next matching `WAITING` subscriber using
   * the persisted `offeredStartTime` + `offeredTableId` (surviving opportunistic
   * `holdService.cleanupExpired()` sweeps).
   */
  async function handleAlertExpiry(
    venueId: string,
    alertId: string,
    currentNow: Date = now()
  ): Promise<HandleAlertExpiryResult> {
    const existing = await store.findById(alertId);
    if (!existing || existing.venueId !== venueId || existing.status !== "NOTIFIED") {
      return { expired: false, cascaded: false };
    }
    if (existing.expiresAt && existing.expiresAt > currentNow) {
      return { expired: false, cascaded: false };
    }

    const holdSlot = existing.holdId ? await peekHold(existing.holdId) : null;
    if (holdSlot?.expiresAt && holdSlot.expiresAt > currentNow) {
      if (scheduleExpiry) {
        const delayMs = Math.max(0, holdSlot.expiresAt.getTime() - currentNow.getTime());
        try {
          // A NOTIFIED alert always has a claim token; the fallback only satisfies the type.
          const claimToken = existing.claimToken ?? "";
          await scheduleExpiry({
            alertId: existing.id,
            venueId,
            claimToken,
            delayMs,
            rescheduledAt: currentNow,
          });
        } catch (err) {
          serviceLog().warn(
            { err, alertId: existing.id, venueId },
            "slot-alert expiry reschedule failed"
          );
        }
      }
      return { expired: false, cascaded: false };
    }

    const expired = await store.markExpired(existing.id);
    if (!expired) {
      return { expired: false, cascaded: false };
    }

    if (holdSlot) {
      await releaseHeldSlot(
        venueId,
        existing.id,
        holdSlot,
        "could not release deposit of expired slot-alert hold"
      );
    }

    const startTime = existing.offeredStartTime?.toISOString() ?? holdSlot?.startTime;
    const tableId = existing.offeredTableId ?? holdSlot?.tableId;
    if (!startTime) {
      return { expired: true, cascaded: false };
    }

    const tableMax = tableId ? await getTableMaxCovers(tableId) : null;
    const capacity = Math.max(tableMax ?? 0, holdSlot?.partySize ?? 0, existing.partySize);

    const cascaded = await backfillSlot(
      {
        venueId,
        date: existing.date,
        startTime,
        opened: WHOLE_DAY,
        tableId,
        capacity,
      },
      currentNow
    );

    return { expired: true, cascaded: cascaded.matched };
  }

  async function suppressWaitingForFulfillment(
    alert: Pick<SlotAlertRecord, "id" | "venueId" | "date" | "guestEmail" | "guestPhone">
  ): Promise<void> {
    if (!store.suppressWaitingForGuest) return;
    const guestEmail = normalizeEmail(alert.guestEmail);
    const guestPhone = normalizePhone(alert.guestPhone);
    if (!guestEmail && !guestPhone) return;
    await store.suppressWaitingForGuest(alert.venueId, alert.date, {
      excludeAlertId: alert.id,
      guestEmail,
      guestPhone,
    });
  }

  async function releaseOfferAndCascade(
    venueId: string,
    alert: SlotAlertRecord,
    currentNow: Date
  ): Promise<boolean> {
    const holdSlot = alert.holdId ? await peekHold(alert.holdId) : null;
    if (holdSlot) {
      await releaseHeldSlot(
        venueId,
        alert.id,
        holdSlot,
        "could not release deposit of released slot-alert hold"
      );
    }

    const startTime = alert.offeredStartTime?.toISOString() ?? holdSlot?.startTime;
    const tableId = alert.offeredTableId ?? holdSlot?.tableId;
    if (!startTime) return false;

    const tableMax = tableId ? await getTableMaxCovers(tableId) : null;
    const capacity = Math.max(tableMax ?? 0, holdSlot?.partySize ?? 0, alert.partySize);

    const cascaded = await backfillSlot(
      {
        venueId,
        date: alert.date,
        startTime,
        opened: WHOLE_DAY,
        tableId,
        capacity,
      },
      currentNow
    );
    return cascaded.matched;
  }

  function matchesManageTokenHash(alert: SlotAlertRecord, token: string): boolean {
    if (!alert.manageTokenHash) return false;
    return secureCompareHex(hashSlotAlertManageToken(token), alert.manageTokenHash);
  }

  async function getStatusByManageToken(
    venueId: string,
    alertId: string,
    manageToken: string
  ): Promise<SlotAlertRecord | null> {
    const alert = await store.findById(alertId);
    if (!alert || alert.venueId !== venueId) return null;
    if (!matchesManageTokenHash(alert, manageToken)) return null;
    return alert;
  }

  async function declineByManageToken(
    venueId: string,
    alertId: string,
    manageToken: string,
    currentNow: Date = now()
  ): Promise<SlotAlertManageResult> {
    const alert = await store.findById(alertId);
    if (!alert || alert.venueId !== venueId || !matchesManageTokenHash(alert, manageToken)) {
      return { ok: false, reason: "not_found" };
    }
    if (alert.status === "CANCELLED" && alert.declinedAt) {
      return { ok: true, alert, cascaded: false };
    }
    if (alert.status !== "NOTIFIED" && alert.status !== "WAITING") {
      return { ok: false, reason: "invalid_state" };
    }
    if (!store.markCancelled) {
      return { ok: false, reason: "invalid_state" };
    }
    const cancelled = await store.markCancelled(alert.id, {
      expectedStatuses: ["NOTIFIED", "WAITING"],
      declinedAt: currentNow,
    });
    if (!cancelled) {
      return { ok: false, reason: "invalid_state" };
    }
    const cascaded =
      cancelled.previousStatus === "NOTIFIED"
        ? await releaseOfferAndCascade(venueId, alert, currentNow)
        : false;
    return { ok: true, alert: cancelled.alert, cascaded };
  }

  async function cancelByManageToken(
    venueId: string,
    alertId: string,
    manageToken: string,
    currentNow: Date = now()
  ): Promise<SlotAlertManageResult> {
    const alert = await store.findById(alertId);
    if (!alert || alert.venueId !== venueId || !matchesManageTokenHash(alert, manageToken)) {
      return { ok: false, reason: "not_found" };
    }
    if (alert.status === "CANCELLED") {
      return { ok: true, alert, cascaded: false };
    }
    if (alert.status !== "NOTIFIED" && alert.status !== "WAITING") {
      return { ok: false, reason: "invalid_state" };
    }
    if (!store.markCancelled) {
      return { ok: false, reason: "invalid_state" };
    }
    const cancelled = await store.markCancelled(alert.id, {
      expectedStatuses: ["NOTIFIED", "WAITING"],
    });
    if (!cancelled) {
      return { ok: false, reason: "invalid_state" };
    }
    const cascaded =
      cancelled.previousStatus === "NOTIFIED"
        ? await releaseOfferAndCascade(venueId, alert, currentNow)
        : false;
    return { ok: true, alert: cancelled.alert, cascaded };
  }

  /**
   * Validates a claim token (`POST /slot-alerts/claim`). If the alert or its hold
   * has already expired, triggers `handleAlertExpiry` cleanly so the cascade still
   * fires before returning `expired`. Revalidates availability rules and claims
   * atomically via CAS so concurrent claims allow exactly one winner.
   */
  async function claimByToken(
    venueId: string,
    claimToken: string,
    currentNow: Date = now()
  ): Promise<ClaimSlotAlertResult> {
    const alert = await store.findByClaimToken(claimToken);
    if (!alert || alert.venueId !== venueId) {
      return { ok: false, reason: "not_found" };
    }
    if (alert.status === "CLAIMED") {
      return { ok: false, reason: "already_claimed" };
    }
    if (alert.status !== "NOTIFIED") {
      return { ok: false, reason: "expired" };
    }
    if (!alert.holdId) {
      await handleAlertExpiry(venueId, alert.id, currentNow).catch(() => undefined);
      return { ok: false, reason: "expired" };
    }

    const hold = await getHoldById(alert.holdId);
    if (!hold || hold.venueId !== venueId || new Date(hold.expiresAt) <= currentNow) {
      await handleAlertExpiry(venueId, alert.id, currentNow).catch(() => undefined);
      return { ok: false, reason: "expired" };
    }

    const venue = await getVenue(venueId);
    if (!venue) {
      return { ok: false, reason: "not_found" };
    }
    const venueToday = localDateTimeOf(currentNow, venue.ianaTimezone).date;
    if (alert.date < serviceCutoff(venueToday)) {
      await handleAlertExpiry(venueId, alert.id, currentNow).catch(() => undefined);
      return { ok: false, reason: "expired" };
    }

    if (revalidateAvailability) {
      const stillAvailable = await revalidateAvailability({
        venueId,
        date: hold.date,
        startTime: hold.startTime,
        endTime: hold.endTime,
        partySize: hold.partySize,
        tableId: hold.tableId,
        combinationId: hold.combinationId,
        holdId: hold.id,
        now: currentNow,
      });
      if (!stillAvailable) {
        return { ok: false, reason: "unavailable" };
      }
    }

    const claimed = store.markClaimed ? await store.markClaimed(alert.id) : alert;
    if (!claimed) {
      return { ok: false, reason: "already_claimed" };
    }

    await suppressWaitingForFulfillment(claimed);
    await watchHold?.(hold);
    return { ok: true, alert: claimed, hold };
  }

  async function markClaimedByHoldId(venueId: string, holdId: string): Promise<number> {
    return store.markClaimedByHoldId(venueId, holdId);
  }

  async function expireAndCascade(
    venueId: string,
    currentNow: Date = now()
  ): Promise<ExpireAndCascadeResult> {
    if (store.expirePastDates) {
      const venue = await getVenue(venueId);
      if (venue) {
        const venueToday = localDateTimeOf(currentNow, venue.ianaTimezone).date;
        await store.expirePastDates(venueId, serviceCutoff(venueToday));
      }
    }

    const overdue = await store.findExpiredNotified(venueId, currentNow);
    let expiredCount = 0;
    let cascadedCount = 0;

    for (const alert of overdue) {
      const outcome = await handleAlertExpiry(venueId, alert.id, currentNow);
      if (outcome.expired) expiredCount += 1;
      if (outcome.cascaded) cascadedCount += 1;
    }

    return { expiredCount, cascadedCount };
  }

  return {
    createAlert,
    backfillSlot,
    backfillCancelledReservation,
    claimByToken,
    getStatusByManageToken,
    declineByManageToken,
    cancelByManageToken,
    handleAlertExpiry,
    markClaimedByHoldId,
    expireAndCascade,
  };
}

export type SlotAlertService = ReturnType<typeof createSlotAlertService>;

export interface DefaultSlotAlertServiceOptions {
  dispatcher?: Pick<
    NotificationDispatcher,
    "sendClosureEmail" | "sendClosureSms" | "emailEnabled" | "smsEnabled"
  >;
  smsAdapter?: Pick<SmsPort, "sendClosureNotice"> | null;
  scheduleExpiry?: (input: SlotAlertExpiryRequest) => Promise<void>;
  /** Told of each claimed hold, so that its table moves on if the guest never books (#14291). */
  watchHold?: (hold: ReservationHold) => Promise<void>;
  claimBaseUrl?: string;
}

/**
 * Builds the production Prisma-backed SlotAlertService wired to the existing
 * email (Resend via NotificationDispatcher), SMS (Twilio), and BullMQ scheduler adapters.
 */
export function createDefaultSlotAlertService(
  options: DefaultSlotAlertServiceOptions = {}
): SlotAlertService {
  const { dispatcher, smsAdapter, scheduleExpiry, watchHold, claimBaseUrl } = options;

  return createSlotAlertService({
    store: createPrismaSlotAlertStore(),
    async getVenue(venueId) {
      return prisma.venue.findUnique({
        where: { id: venueId },
        select: { id: true, name: true, slug: true, ianaTimezone: true },
      });
    },
    async getTableMaxCovers(tableId) {
      const table = await prisma.table.findUnique({
        where: { id: tableId },
        select: { capacity: true, maxCovers: true },
      });
      return table ? tableMaxCovers(table) : null;
    },
    createHold: (input, sessionId, holdOptions) =>
      holdService.create(input, sessionId, holdOptions),
    async listOpenTimes(venueId, date, partySize) {
      const { slots } = await availabilityService.getDayAvailability(venueId, date, partySize);
      return slots
        .filter((slot) => slot.available)
        .map((slot) => ({
          time: slot.time,
          tableIds: [
            ...(slot.tables ?? []).map(({ id }) => id),
            ...(slot.combination?.tableIds ?? []),
          ],
        }));
    },
    getHoldById: (holdId) => holdService.getById(holdId),
    async peekHold(holdId) {
      const hold = await prisma.reservationHold.findUnique({
        where: { id: holdId },
        select: {
          id: true,
          venueId: true,
          tableId: true,
          date: true,
          startTime: true,
          partySize: true,
          sessionId: true,
          expiresAt: true,
        },
      });
      if (!hold) return null;
      return {
        id: hold.id,
        venueId: hold.venueId,
        tableId: hold.tableId,
        date: toDateString(hold.date),
        startTime: hold.startTime.toISOString(),
        partySize: hold.partySize,
        sessionId: hold.sessionId,
        expiresAt: hold.expiresAt,
      };
    },
    releaseHold: (holdId, sessionId) => holdService.release(holdId, sessionId),
    voidHoldDeposit: async (holdId, venueId) =>
      (await releaseExpiringHolds([{ id: holdId, venueId }])).includes(holdId),
    async revalidateAvailability(input) {
      const start = new Date(input.startTime);
      const end = new Date(input.endTime);
      const loaded = await loadAvailabilitySnapshot(
        input.venueId,
        addDays(input.date, -1),
        input.date,
        input.now
      );
      const req = {
        start,
        end,
        partySize: input.partySize,
        channel: "online" as const,
        tableId: input.tableId,
        ...(input.combinationId ? { combinationId: input.combinationId } : {}),
      };
      if (loaded.snapshotV2) {
        const snapV2 = {
          ...loaded.snapshotV2,
          holds: loaded.snapshotV2.holds.filter((h) => h.id !== input.holdId),
        };
        const window = bookingWindow(loaded.venueSettings, input.now, snapV2.timezone);
        return (
          runPipelineV2(snapV2, req, input.now, {
            window: { earliest: window.earliest, latestLocalDate: window.latestLocalDate },
          }).outcome === "available"
        );
      }
      const snap = {
        ...loaded.snapshot,
        holds: loaded.snapshot.holds.filter((h) => h.id !== input.holdId),
      };
      const window = bookingWindow(loaded.venueSettings, input.now, snap.timezone);
      return (
        runPipeline(snap, req, input.now, {
          window: { earliest: window.earliest, latestLocalDate: window.latestLocalDate },
        }).outcome === "available"
      );
    },
    scheduleExpiry,
    watchHold,
    // With no provider configured the adapter's send is a silent no-op, not a delivery.
    sendEmail: dispatcher?.emailEnabled ? (input) => dispatcher.sendClosureEmail(input) : undefined,
    sendSms: smsAdapter
      ? (input) => smsAdapter.sendClosureNotice(input)
      : dispatcher?.smsEnabled
        ? (input) => dispatcher.sendClosureSms(input)
        : undefined,
    claimBaseUrl,
  });
}

/**
 * Expires overdue `NOTIFIED` slot alerts for a venue inside its RLS venue context
 * and cascades their freed slots cleanly to the next matching `WAITING` subscriber.
 */
export async function expireAndCascadeSlotAlerts(options: {
  venueId: string;
  now?: Date;
  service?: SlotAlertService;
}): Promise<ExpireAndCascadeResult> {
  const service = options.service ?? createDefaultSlotAlertService();
  return runWithVenueContext(options.venueId, () =>
    service.expireAndCascade(options.venueId, options.now)
  );
}
