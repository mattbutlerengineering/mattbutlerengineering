import { randomBytes, randomUUID } from "node:crypto";
import { localDateTimeOf } from "@mbe/availability";
import {
  toDateString,
  type CreateSlotAlertBody,
  type Reservation,
  type ReservationHold,
  type SlotAlertStatus,
} from "@mbe/types";
import { prisma } from "./database.js";
import { holdService, type CreateHoldResult } from "./hold.js";
import { releaseExpiringHolds } from "./hold-expiry.js";
import { serviceLog } from "./service-log.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { buildSlotAlertClaimUrl } from "../notifications/manage-url.js";
import { escapeHtml } from "../notifications/sanitize.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { SmsPort } from "../notifications/sms-port.js";

/** Pre-held claim window granted to a notified cancellation-backfill subscriber (15 minutes). */
export const SLOT_ALERT_HOLD_DURATION_MINUTES = 15;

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
  createdAt: Date;
  updatedAt: Date;
}

export interface FreedSlotMatchInput {
  date: string;
  /** Venue-local minute since midnight (0..1439). */
  slotMin: number;
  /** Capacity of the freed table (or cancelled reservation party size fallback). */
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
  return alert.windowStartMin <= slot.slotMin && slot.slotMin <= alert.windowEndMin;
}

/**
 * Pure matcher: returns all matching `WAITING` alerts ordered FIFO by `createdAt`.
 */
export function findMatchingSlotAlerts<
  T extends Pick<
    SlotAlertRecord,
    "status" | "date" | "partySize" | "windowStartMin" | "windowEndMin" | "createdAt"
  >,
>(alerts: readonly T[], slot: FreedSlotMatchInput): T[] {
  return alerts
    .filter((alert) => matchesSlotAlert(alert, slot))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/** Formats minutes since midnight (e.g. `1140`) as a 12-hour clock label (`"7:00 PM"`). */
export function formatMinutesLabel(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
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
}

export interface SlotAlertStore {
  findDuplicateWaiting(
    venueId: string,
    input: CreateSlotAlertStoreInput
  ): Promise<SlotAlertRecord | null>;
  create(data: CreateSlotAlertStoreInput): Promise<SlotAlertRecord>;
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
  markClaimedByHoldId(venueId: string, holdId: string): Promise<number>;
  markExpired(id: string): Promise<SlotAlertRecord | null>;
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

export interface SlotAlertServiceDeps {
  store: SlotAlertStore;
  getVenue(venueId: string): Promise<SlotAlertVenueInfo | null>;
  getTableCapacity(tableId: string): Promise<number | null>;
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
  getHoldById(holdId: string): Promise<ReservationHold | null>;
  peekHold(holdId: string): Promise<PeekedHoldSlot | null>;
  releaseHold(holdId: string, sessionId: string): Promise<boolean>;
  voidHoldDeposit?: (holdId: string, venueId: string) => Promise<boolean>;
  scheduleExpiry?: (input: { alertId: string; venueId: string; delayMs: number }) => Promise<void>;
  sendEmail?: (input: { to: string; subject: string; html: string }) => Promise<void>;
  sendSms?: (input: { to: string; body: string }) => Promise<void>;
  claimBaseUrl?: string;
  generateClaimToken?: () => string;
  now?: () => Date;
}

export type CreateSlotAlertResult =
  | { ok: true; alert: SlotAlertRecord; deduplicated: boolean }
  | { ok: false; reason: "past_date" | "venue_not_found" };

export type BackfillSlotResult =
  | { matched: true; alert: SlotAlertRecord; hold: ReservationHold; claimUrl: string }
  | { matched: false };

export type ClaimSlotAlertResult =
  | { ok: true; alert: SlotAlertRecord; hold: ReservationHold }
  | { ok: false; reason: "not_found" | "expired" | "already_claimed" };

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

function createPrismaSlotAlertStore(): SlotAlertStore {
  return {
    async findDuplicateWaiting(venueId, input) {
      const contactOr: Array<Record<string, unknown>> = [];
      if (input.guestEmail) {
        contactOr.push({ guestEmail: { equals: input.guestEmail, mode: "insensitive" } });
      }
      if (input.guestPhone) {
        contactOr.push({ guestPhone: input.guestPhone });
      }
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
      return prisma.slotAlert.create({ data });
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

    async markClaimedByHoldId(venueId, holdId) {
      const result = await prisma.slotAlert.updateMany({
        where: { venueId, holdId, status: "NOTIFIED" },
        data: { status: "CLAIMED" },
      });
      return result.count;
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
  const venueName = escapeHtml(payload.venue.name);
  const guestName = escapeHtml(payload.alert.guestName);
  const slotDate = escapeHtml(payload.slotDate);
  const slotTime = escapeHtml(payload.slotTimeLabel);
  const claimUrl = escapeHtml(payload.claimUrl);
  const partySize = payload.alert.partySize;
  const partyLabel = partySize === 1 ? "1 guest" : `${partySize} guests`;

  return [
    `<p>Hi ${guestName},</p>`,
    `<p>Good news! A table for ${partyLabel} just opened at <strong>${venueName}</strong> on ${slotDate} at ${slotTime}.</p>`,
    `<p>We are holding this table for you for ${SLOT_ALERT_HOLD_DURATION_MINUTES} minutes. Complete your booking before the hold expires:</p>`,
    `<p><a href="${claimUrl}">Claim your table</a></p>`,
  ].join("");
}

function buildSmsBody(payload: SlotAlertNotificationPayload): string {
  return `${payload.venue.name}: A table for ${payload.alert.partySize} opened on ${payload.slotDate} at ${payload.slotTimeLabel}. Held for ${SLOT_ALERT_HOLD_DURATION_MINUTES} min — claim now: ${payload.claimUrl}`;
}

export function createSlotAlertService(deps: SlotAlertServiceDeps) {
  const {
    store,
    getVenue,
    getTableCapacity,
    createHold,
    getHoldById,
    peekHold,
    releaseHold,
    voidHoldDeposit = async () => true,
    scheduleExpiry,
    sendEmail,
    sendSms,
    claimBaseUrl = "",
    generateClaimToken = () => randomBytes(24).toString("base64url"),
    now = () => new Date(),
  } = deps;

  async function dispatchNotification(payload: SlotAlertNotificationPayload): Promise<void> {
    if (payload.alert.guestEmail && sendEmail) {
      try {
        await sendEmail({
          to: payload.alert.guestEmail,
          subject: `A table just opened at ${payload.venue.name}`,
          html: buildEmailHtml(payload),
        });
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
      } catch (err) {
        serviceLog().warn(
          { err, alertId: payload.alert.id, venueId: payload.venue.id },
          "slot-alert backfill SMS dispatch failed"
        );
      }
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
    };

    const existing = await store.findDuplicateWaiting(venueId, normalized);
    if (existing) {
      return { ok: true, alert: existing, deduplicated: true };
    }

    const alert = await store.create(normalized);
    return { ok: true, alert, deduplicated: false };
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

  async function backfillSlot(
    input: {
      venueId: string;
      date: string;
      startTime: string;
      tableId?: string;
      capacity: number;
    },
    currentNow: Date = now()
  ): Promise<BackfillSlotResult> {
    const startInstant = new Date(input.startTime);
    if (Number.isNaN(startInstant.getTime()) || startInstant <= currentNow) {
      return { matched: false };
    }

    const venue = await getVenue(input.venueId);
    if (!venue) return { matched: false };

    const local = localDateTimeOf(startInstant, venue.ianaTimezone);
    const waiting = await store.findWaitingForDate(input.venueId, input.date);
    if (waiting.length === 0) return { matched: false };

    const candidates = findMatchingSlotAlerts(waiting, {
      date: input.date,
      slotMin: local.minute,
      capacity: input.capacity,
    });
    if (candidates.length === 0) return { matched: false };

    const slotTimeLabel = formatMinutesLabel(local.minute);

    for (const candidate of candidates) {
      const sessionId = randomUUID();
      const hold = await tryHoldForCandidate(input, candidate.partySize, sessionId);
      if (!hold) continue;

      const claimToken = generateClaimToken();
      const expiresAt = new Date(hold.expiresAt);
      let notified: SlotAlertRecord | null;
      try {
        notified = await store.markNotified(candidate.id, {
          claimToken,
          holdId: hold.id,
          offeredStartTime: startInstant,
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

      if (scheduleExpiry) {
        const delayMs = Math.max(0, expiresAt.getTime() - currentNow.getTime());
        try {
          await scheduleExpiry({
            alertId: notified.id,
            venueId: input.venueId,
            delayMs,
          });
        } catch (err) {
          serviceLog().warn(
            { err, alertId: notified.id, venueId: input.venueId },
            "slot-alert expiry job not scheduled"
          );
        }
      }

      const claimUrl = buildSlotAlertClaimUrl(claimBaseUrl, venue.slug, claimToken);
      await dispatchNotification({
        alert: notified,
        venue,
        slotDate: input.date,
        slotTimeLabel,
        claimUrl,
        expiresAt,
      });

      return { matched: true, alert: notified, hold, claimUrl };
    }

    return { matched: false };
  }

  async function backfillCancelledReservation(
    reservation: Pick<Reservation, "venueId" | "date" | "startTime" | "tableId" | "partySize">,
    currentNow: Date = now()
  ): Promise<BackfillSlotResult> {
    if (!reservation.venueId) return { matched: false };

    const tableCapacity = reservation.tableId ? await getTableCapacity(reservation.tableId) : null;
    const capacity = Math.max(tableCapacity ?? 0, reservation.partySize);

    return backfillSlot(
      {
        venueId: reservation.venueId,
        date: reservation.date,
        startTime: reservation.startTime,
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
          await scheduleExpiry({ alertId: existing.id, venueId, delayMs });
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
      let depositReleased = false;
      try {
        depositReleased = await voidHoldDeposit(holdSlot.id, venueId);
      } catch (err) {
        serviceLog().warn(
          { err, alertId: existing.id, holdId: holdSlot.id, venueId },
          "could not release deposit of expired slot-alert hold"
        );
      }
      // Only delete the hold row once its deposit (if any) is voided: a deposit is visible
      // to its venue under RLS only through its hold row, so keeping an expired hold lets
      // cleanupExpired() retry instead of stranding an authorised Stripe intent (ADR-040).
      if (depositReleased) {
        await releaseHold(holdSlot.id, holdSlot.sessionId).catch(() => false);
      }
    }

    const startTime = existing.offeredStartTime?.toISOString() ?? holdSlot?.startTime;
    const tableId = existing.offeredTableId ?? holdSlot?.tableId;
    if (!startTime) {
      return { expired: true, cascaded: false };
    }

    const tableCapacity = tableId ? await getTableCapacity(tableId) : null;
    const capacity = Math.max(tableCapacity ?? 0, holdSlot?.partySize ?? 0, existing.partySize);

    const cascaded = await backfillSlot(
      {
        venueId,
        date: existing.date,
        startTime,
        tableId,
        capacity,
      },
      currentNow
    );

    return { expired: true, cascaded: cascaded.matched };
  }

  /**
   * Validates a claim token (`POST /slot-alerts/claim`). If the alert or its hold
   * has already expired, triggers `handleAlertExpiry` cleanly so the cascade still
   * fires before returning `expired`.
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

    return { ok: true, alert, hold };
  }

  async function markClaimedByHoldId(venueId: string, holdId: string): Promise<number> {
    return store.markClaimedByHoldId(venueId, holdId);
  }

  async function expireAndCascade(
    venueId: string,
    currentNow: Date = now()
  ): Promise<ExpireAndCascadeResult> {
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
    handleAlertExpiry,
    markClaimedByHoldId,
    expireAndCascade,
  };
}

export type SlotAlertService = ReturnType<typeof createSlotAlertService>;

export interface DefaultSlotAlertServiceOptions {
  dispatcher?: Pick<NotificationDispatcher, "sendClosureEmail" | "sendClosureSms" | "smsEnabled">;
  smsAdapter?: Pick<SmsPort, "sendClosureNotice"> | null;
  scheduleExpiry?: (input: { alertId: string; venueId: string; delayMs: number }) => Promise<void>;
  claimBaseUrl?: string;
}

/**
 * Builds the production Prisma-backed SlotAlertService wired to the existing
 * email (Resend via NotificationDispatcher), SMS (Twilio), and BullMQ scheduler adapters.
 */
export function createDefaultSlotAlertService(
  options: DefaultSlotAlertServiceOptions = {}
): SlotAlertService {
  const { dispatcher, smsAdapter, scheduleExpiry, claimBaseUrl } = options;

  return createSlotAlertService({
    store: createPrismaSlotAlertStore(),
    async getVenue(venueId) {
      return prisma.venue.findUnique({
        where: { id: venueId },
        select: { id: true, name: true, slug: true, ianaTimezone: true },
      });
    },
    async getTableCapacity(tableId) {
      const table = await prisma.table.findUnique({
        where: { id: tableId },
        select: { capacity: true },
      });
      return table?.capacity ?? null;
    },
    createHold: (input, sessionId, holdOptions) =>
      holdService.create(input, sessionId, holdOptions),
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
    scheduleExpiry,
    sendEmail: dispatcher ? (input) => dispatcher.sendClosureEmail(input) : undefined,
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
