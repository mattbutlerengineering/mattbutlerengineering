/**
 * Reliable post-commit delivery, reminder/calendar reconciliation, stale-notice
 * suppression, and provider-evidence state tracking for automated reservation
 * time upgrades (#13123, part of #13115).
 *
 * Guarantees:
 * - Notices are sent ONLY for already-committed `reservation_time_upgrade_notifications`
 *   rows (written atomically inside `bookSlot` in `time-upgrade-matcher.ts`).
 * - Idempotent across duplicate events, concurrent workers, and partial-delivery
 *   retries (`idempotencyKey`, CAS claim, per-channel `deliveredChannels`).
 * - Re-reads the latest reservation revision at send time; suppresses stale
 *   notices (`CANCELLED`) when the reservation was later edited or cancelled.
 * - Formats old and new venue-local times with DST-safe zone abbreviations
 *   (e.g. "1:30 AM EDT" -> "1:30 AM EST"), plus service date and manage link.
 * - Updates `status` to `SENT` only on actual provider acceptance evidence.
 * - Provider failure or timeout marks `FAILED` and NEVER reverses the committed move.
 * - Stores strictly non-PII delivery metadata under `payload.delivery`.
 */
import {
  resolveGuestNoticeLocale,
  type CommunicationPreference,
  type Reservation,
} from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import type { JobContext } from "../jobs/index.js";
import { bookingCatalog } from "../notifications/booking-catalogs/index.js";
import { guestSms } from "../notifications/closure-content.js";
import { guestClock } from "../notifications/guest-clock.js";
import { buildManageUrl } from "../notifications/manage-url.js";
import { generateBookingIcal } from "../notifications/ical.js";
import type {
  ProviderDeliveryReceipt,
  TimeUpgradeEmailInput,
  TimeUpgradeSmsInput,
} from "../notifications/index.js";
import { escapeHtml, sanitizeUrl } from "../notifications/sanitize.js";
import { calendarSequence, formatServiceDate } from "../notifications/venue-time.js";
import { buildReminderOps } from "../transitions/plan.js";
import type { JobsPort } from "../transitions/ports.js";
import { timeUpgradeNoticeChannels, type NoticeChannel } from "./contact-policy.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { venueAddressLine } from "./night-of-venue.js";
import { runWithVenueContext } from "./venue-context-store.js";

const DEFAULT_PROVIDER_TIMEOUT_MS = 15_000;
/**
 * How long a send may hold its claim. Past every provider timeout, so its worker is gone, and under
 * the job queue's 60 s lease, so the job the queue runs again finds the notice free (#14609).
 */
const CLAIM_EXPIRY_MS = 2 * DEFAULT_PROVIDER_TIMEOUT_MS;
const MAX_ERROR_LENGTH = 240;
const LIVE_STATUSES: ReadonlySet<string> = new Set(["PENDING", "CONFIRMED"]);

export type TimeUpgradeNotificationDbStatus =
  "PENDING" | "PROCESSING" | "SENT" | "FAILED" | "CANCELLED";

export interface ChannelDeliveryEvidence {
  status: "sent" | "failed" | "skipped";
  providerMessageId?: string | null;
  error?: string | null;
  attemptedAt: string;
}

export interface ManualFollowUpMeta {
  resolvedAt: string;
  resolvedBy?: string | null;
  note?: string | null;
}

export interface TimeUpgradeDeliveryMeta {
  channels?: Partial<Record<NoticeChannel, ChannelDeliveryEvidence>>;
  deliveredChannels?: NoticeChannel[];
  failedChannels?: NoticeChannel[];
  suppressedReason?: string | null;
  calendarUpdated?: boolean;
  remindersReconciled?: boolean;
  manualFollowUp?: ManualFollowUpMeta | null;
}

export interface TimeUpgradeNotificationPayloadSnapshot {
  previousStartTime: string;
  previousEndTime: string;
  previousTableId: string;
  newStartTime: string;
  newEndTime: string;
  newTableId: string;
  serviceDate: string;
  targetLocalTime: string;
  ianaTimezone: string;
  partySize: number;
  durationMinutes: number;
  delivery?: TimeUpgradeDeliveryMeta;
}

export interface TimeUpgradeNoticeRecord {
  id: string;
  venueId: string;
  reservationId: string;
  authorizationId: string;
  status: TimeUpgradeNotificationDbStatus;
  idempotencyKey: string;
  attempts: number;
  lastError: string | null;
  sentAt: Date | null;
  payload: unknown;
  reservation: {
    id: string;
    venueId: string | null;
    status: string;
    date: Date;
    startTime: Date;
    endTime: Date;
    tableId: string;
    partySize: number;
    guestName: string | null;
    guestEmail: string | null;
    guestPhone: string | null;
    communicationPreference: CommunicationPreference | null;
    originHost: string | null;
    locale: string;
    updatedAt: Date;
  } | null;
  venue: {
    id: string;
    name: string;
    ianaTimezone: string;
    settings?: unknown;
  } | null;
}

export interface TimeUpgradeNoticeDeps {
  load(notificationId: string, venueId: string): Promise<TimeUpgradeNoticeRecord | null>;
  claim(notificationId: string, venueId: string): Promise<boolean>;
  save(
    notificationId: string,
    venueId: string,
    data: {
      status: TimeUpgradeNotificationDbStatus;
      attempts?: number;
      lastError: string | null;
      sentAt?: Date | null;
      payload: Prisma.InputJsonObject;
    }
  ): Promise<void>;
  sendEmail(input: TimeUpgradeEmailInput): Promise<ProviderDeliveryReceipt>;
  sendSms(input: TimeUpgradeSmsInput): Promise<ProviderDeliveryReceipt>;
  emailEnabled: boolean;
  smsEnabled: boolean;
  generateManageToken(reservationId: string, guestEmail: string): string;
  manageBaseUrl(originHost: string | null): string;
  jobs?: JobsPort;
  providerTimeoutMs?: number;
  now?: () => Date;
  logger: { warn(details: object, msg: string): void };
}

export type TimeUpgradeDeliveryResult =
  | { outcome: "already_final" }
  | { outcome: "suppressed"; reason: string }
  | { outcome: "sent"; deliveredChannels: NoticeChannel[] }
  | {
      outcome: "failed";
      reason: string;
      deliveredChannels: NoticeChannel[];
      failedChannels: NoticeChannel[];
    };

/** BullMQ-safe stable job id (no colons). */
export function timeUpgradeNoticeJobId(notificationId: string): string {
  return `time-upgrade-notice_${notificationId}`;
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function asChannelArray(value: unknown): NoticeChannel[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is NoticeChannel => v === "email" || v === "sms");
}

export function parseNotificationDeliveryMeta(payload: unknown): TimeUpgradeDeliveryMeta {
  const root = asObject(payload);
  const raw = asObject(root.delivery);
  const meta: TimeUpgradeDeliveryMeta = {};

  if (raw.channels && typeof raw.channels === "object" && !Array.isArray(raw.channels)) {
    meta.channels = raw.channels;
  }
  if (raw.deliveredChannels !== undefined) {
    meta.deliveredChannels = asChannelArray(raw.deliveredChannels);
  }
  if (raw.failedChannels !== undefined) {
    meta.failedChannels = asChannelArray(raw.failedChannels);
  }
  if (typeof raw.suppressedReason === "string" || raw.suppressedReason === null) {
    meta.suppressedReason = raw.suppressedReason;
  }
  if (typeof raw.calendarUpdated === "boolean") {
    meta.calendarUpdated = raw.calendarUpdated;
  }
  if (typeof raw.remindersReconciled === "boolean") {
    meta.remindersReconciled = raw.remindersReconciled;
  }
  if (
    raw.manualFollowUp &&
    typeof raw.manualFollowUp === "object" &&
    !Array.isArray(raw.manualFollowUp)
  ) {
    const mf = raw.manualFollowUp as Record<string, unknown>;
    if (typeof mf.resolvedAt === "string") {
      meta.manualFollowUp = {
        resolvedAt: mf.resolvedAt,
        resolvedBy: typeof mf.resolvedBy === "string" ? mf.resolvedBy : null,
        note: typeof mf.note === "string" ? mf.note : null,
      };
    }
  } else if (raw.manualFollowUp === null) {
    meta.manualFollowUp = null;
  }

  return meta;
}

export function mergeNotificationDeliveryMeta(
  payload: unknown,
  delivery: TimeUpgradeDeliveryMeta
): Prisma.InputJsonObject {
  const root = asObject(payload);
  return {
    ...root,
    delivery,
  } as unknown as Prisma.InputJsonObject;
}

function sanitizeErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Notification provider error";
  // Strip email addresses and phone-like sequences so lastError remains PII-free.
  const scrubbed = raw
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[redacted-email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[redacted-phone]")
    .trim();
  return scrubbed.slice(0, MAX_ERROR_LENGTH) || "Notification provider error";
}

async function withProviderTimeout<T>(
  work: () => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface RenderedTimeUpgradeNotice {
  subject: string;
  html: string;
  smsBody: string;
  ical: string;
  previousDisplay: string;
  newDisplay: string;
  serviceDateDisplay: string;
  manageUrl: string | null;
}

export function buildTimeUpgradeNoticeContent(input: {
  reservationId: string;
  venueName: string;
  venueTimezone: string;
  venueAddress?: string | null;
  serviceDate: string;
  previousStartTime: string;
  newStartTime: string;
  newEndTime: string;
  partySize: number;
  guestName: string | null;
  guestEmail: string | null;
  updatedAt: string;
  manageUrl: string;
  /** The language the guest booked in (#14727, #14739). */
  locale?: string;
}): RenderedTimeUpgradeNotice {
  const locale = resolveGuestNoticeLocale(input.locale);
  const copy = bookingCatalog(locale).timeUpgrade;
  const previousLocal = guestClock(
    input.previousStartTime,
    input.venueTimezone,
    input.serviceDate,
    locale
  );
  const newLocal = guestClock(input.newStartTime, input.venueTimezone, input.serviceDate, locale);
  // The day the guest arrives: a time after midnight falls on the day after its service date.
  const serviceDateDisplay = formatServiceDate(newLocal.date, locale);
  const previousText =
    previousLocal.date === newLocal.date
      ? previousLocal.clockWithZone
      : `${previousLocal.clockWithZone} (${formatServiceDate(previousLocal.date, locale)})`;
  const safeManageUrl = sanitizeUrl(input.manageUrl);

  const subject = copy.subject(input.venueName, serviceDateDisplay);
  const safeOld = escapeHtml(previousText);
  const safeNew = escapeHtml(newLocal.clockWithZone);
  const body = copy.body({
    venue: escapeHtml(input.venueName),
    date: escapeHtml(serviceDateDisplay),
    party: input.partySize,
  });

  const manageSection = safeManageUrl
    ? `<p><a href="${escapeHtml(safeManageUrl)}">${copy.manageLink}</a></p>`
    : "";

  const html = [
    `<h1>${copy.heading}</h1>`,
    `<p>${copy.hello(input.guestName ? escapeHtml(input.guestName) : null)}</p>`,
    `<p>${body}</p>`,
    `<p><strong>${copy.previousTime}</strong> ${safeOld}<br /><strong>${copy.newTime}</strong> ${safeNew}</p>`,
    `<p>${copy.calendarAttached}</p>`,
    manageSection,
  ]
    .filter(Boolean)
    .join("\n");

  // Never truncate the manage link.
  const smsBody = guestSms(
    copy.sms({
      venue: input.venueName,
      date: serviceDateDisplay,
      party: input.partySize,
      previous: previousText,
      next: newLocal.clockWithZone,
      url: safeManageUrl,
    }),
    locale
  );

  const ical = generateBookingIcal(
    {
      reservationId: input.reservationId,
      date: input.serviceDate,
      startTime: input.newStartTime,
      endTime: input.newEndTime,
      partySize: input.partySize,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      venueName: input.venueName,
      venueTimezone: input.venueTimezone,
      venueAddress: input.venueAddress,
      sequence: calendarSequence(input.updatedAt),
      locale: input.locale,
    },
    "REQUEST"
  );

  return {
    subject,
    html,
    smsBody,
    ical,
    previousDisplay: previousLocal.clockWithZone,
    newDisplay: newLocal.clockWithZone,
    serviceDateDisplay,
    manageUrl: safeManageUrl,
  };
}

/**
 * Replaces existing reminder jobs with the reservation's latest revision (and
 * cancels any reminder whose fire time has already passed).
 */
export async function reconcileTimeUpgradeReminders(
  jobs: JobsPort,
  reservation: Pick<Reservation, "id" | "venueId" | "startTime">,
  now: Date
): Promise<void> {
  const ops = buildReminderOps(reservation, now, "replace-if-present");
  for (const op of ops) {
    if (op.op === "cancel") {
      await jobs.cancel(op.jobId, { forMove: true, venueId: op.moveVenueId });
    } else if (op.op === "replace-if-present") {
      if (jobs.replaceIfPresent) {
        await jobs.replaceIfPresent(op.jobType, op.payload, op.delayMs, op.jobId);
      } else if (await jobs.cancel(op.jobId)) {
        await jobs.schedule(op.jobType, op.payload, op.delayMs, op.jobId);
      }
    }
  }
}

function checkStaleReason(
  record: TimeUpgradeNoticeRecord,
  payload: Partial<TimeUpgradeNotificationPayloadSnapshot>
): string | null {
  const res = record.reservation;
  if (!res) return "reservation_missing";
  if (res.status === "CANCELLED") return "reservation_cancelled";
  if (!LIVE_STATUSES.has(res.status)) return "reservation_not_active";

  // Only another start time makes the notice wrong: a table or end time staff changed since does not
  // tell the guest that they moved (#14609).
  if (payload.newStartTime && res.startTime.toISOString() !== payload.newStartTime) {
    return "reservation_modified";
  }
  return null;
}

/**
 * Delivers one committed time-upgrade notification with idempotency, staleness
 * suppression, reminder/calendar reconciliation, and honest provider evidence.
 */
export async function deliverTimeUpgradeNotice(
  input: { notificationId: string; venueId: string },
  deps: TimeUpgradeNoticeDeps,
  ctx: Pick<JobContext, "isFinalAttempt">
): Promise<TimeUpgradeDeliveryResult> {
  return runWithVenueContext(input.venueId, async () => {
    const now = (deps.now ?? (() => new Date()))();
    const timeoutMs = deps.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;

    const record = await deps.load(input.notificationId, input.venueId);
    if (!record || record.status === "SENT" || record.status === "CANCELLED") {
      return { outcome: "already_final" };
    }

    const payload = asObject(record.payload) as Partial<TimeUpgradeNotificationPayloadSnapshot>;
    const meta = parseNotificationDeliveryMeta(record.payload);
    const channelsMap: Partial<Record<NoticeChannel, ChannelDeliveryEvidence>> = {
      ...(meta.channels ?? {}),
    };

    // 1. Suppress stale notices after a later edit or cancellation.
    const staleReason = checkStaleReason(record, payload);
    if (staleReason !== null) {
      await deps.save(record.id, record.venueId, {
        status: "CANCELLED",
        lastError: `suppressed:${staleReason}`,
        payload: mergeNotificationDeliveryMeta(record.payload, {
          ...meta,
          channels: channelsMap,
          suppressedReason: staleReason,
        }),
      });
      return { outcome: "suppressed", reason: staleReason };
    }

    const reservation = record.reservation!;
    const venue = record.venue;
    if (!venue) {
      const reason = "venue_missing";
      await deps.save(record.id, record.venueId, {
        status: "FAILED",
        attempts: record.attempts + 1,
        lastError: reason,
        payload: mergeNotificationDeliveryMeta(record.payload, {
          ...meta,
          channels: channelsMap,
          failedChannels: [],
        }),
      });
      return {
        outcome: "failed",
        reason,
        deliveredChannels: meta.deliveredChannels ?? [],
        failedChannels: [],
      };
    }

    // 2. Atomic claim prevents two concurrent workers from sending duplicates.
    const claimed = await deps.claim(record.id, record.venueId);
    if (!claimed) {
      return { outcome: "already_final" };
    }

    // 3. Reconcile reminder jobs against the latest reservation revision (best-effort).
    let remindersReconciled = meta.remindersReconciled ?? false;
    if (deps.jobs && !remindersReconciled) {
      try {
        await reconcileTimeUpgradeReminders(
          deps.jobs,
          {
            id: reservation.id,
            venueId: reservation.venueId,
            startTime: reservation.startTime.toISOString(),
          },
          now
        );
        remindersReconciled = true;
      } catch (err) {
        deps.logger.warn(
          { err, notificationId: record.id, venueId: record.venueId },
          "time-upgrade reminder reconciliation failed"
        );
      }
    }

    // 4. Resolve usable channels from current guest contact prefs & configured providers.
    const contacts = {
      hasEmail: deps.emailEnabled && Boolean(reservation.guestEmail?.trim()),
      hasSms: deps.smsEnabled && Boolean(reservation.guestPhone?.trim()),
    };
    const chosen = timeUpgradeNoticeChannels(reservation.communicationPreference, contacts);
    const deliveredSet = new Set<NoticeChannel>(meta.deliveredChannels ?? []);

    if (chosen.length === 0) {
      const reason = "no_supported_channel";
      await deps.save(record.id, record.venueId, {
        status: "FAILED",
        attempts: record.attempts + 1,
        lastError: reason,
        payload: mergeNotificationDeliveryMeta(record.payload, {
          ...meta,
          channels: channelsMap,
          deliveredChannels: [...deliveredSet],
          failedChannels: [],
          remindersReconciled,
        }),
      });
      return {
        outcome: "failed",
        reason,
        deliveredChannels: [...deliveredSet],
        failedChannels: [],
      };
    }

    const todo = chosen.filter((c) => !deliveredSet.has(c));
    if (todo.length === 0) {
      await deps.save(record.id, record.venueId, {
        status: "SENT",
        sentAt: now,
        lastError: null,
        payload: mergeNotificationDeliveryMeta(record.payload, {
          ...meta,
          channels: channelsMap,
          deliveredChannels: [...deliveredSet],
          failedChannels: [],
          calendarUpdated: deliveredSet.has("email"),
          remindersReconciled,
        }),
      });
      return { outcome: "sent", deliveredChannels: [...deliveredSet] };
    }

    // 5. Render DST-safe content using the latest committed revision.
    const serviceDate = payload.serviceDate ?? reservation.date.toISOString().slice(0, 10);
    const timezone = payload.ianaTimezone ?? venue.ianaTimezone;
    const manageBaseUrl = deps.manageBaseUrl(reservation.originHost);
    const tokenEmail = reservation.guestEmail?.trim() || "";
    const manageToken = deps.generateManageToken(reservation.id, tokenEmail);
    const manageUrl = buildManageUrl(manageBaseUrl, manageToken);

    const rendered = buildTimeUpgradeNoticeContent({
      reservationId: reservation.id,
      venueName: venue.name,
      venueTimezone: timezone,
      venueAddress: venueAddressLine(venue.settings),
      serviceDate,
      previousStartTime: payload.previousStartTime ?? reservation.startTime.toISOString(),
      newStartTime: reservation.startTime.toISOString(),
      newEndTime: reservation.endTime.toISOString(),
      partySize: reservation.partySize,
      guestName: reservation.guestName,
      guestEmail: reservation.guestEmail,
      updatedAt: reservation.updatedAt.toISOString(),
      manageUrl,
      locale: reservation.locale,
    });

    // 6. Send pending channels with timeout and provider idempotency keys.
    const attemptedAt = now.toISOString();
    const results = await Promise.allSettled(
      todo.map((channel) => {
        const channelKey = `${record.idempotencyKey}:${channel}`;
        if (channel === "email") {
          return withProviderTimeout(
            () =>
              deps.sendEmail({
                to: reservation.guestEmail!.trim(),
                subject: rendered.subject,
                html: rendered.html,
                ical: rendered.ical,
                icalMethod: "REQUEST",
                idempotencyKey: channelKey,
                originHost: reservation.originHost,
              }),
            timeoutMs,
            "email provider"
          );
        }
        return withProviderTimeout(
          () =>
            deps.sendSms({
              to: reservation.guestPhone!.trim(),
              body: rendered.smsBody,
              idempotencyKey: channelKey,
            }),
          timeoutMs,
          "sms provider"
        );
      })
    );

    const failedChannels: NoticeChannel[] = [];
    const failures: unknown[] = [];

    todo.forEach((channel, idx) => {
      const outcome = results[idx]!;
      if (outcome.status === "fulfilled") {
        deliveredSet.add(channel);
        channelsMap[channel] = {
          status: "sent",
          providerMessageId: outcome.value?.providerMessageId ?? null,
          attemptedAt,
        };
      } else {
        failedChannels.push(channel);
        failures.push(outcome.reason);
        channelsMap[channel] = {
          status: "failed",
          error: sanitizeErrorMessage(outcome.reason),
          attemptedAt,
        };
      }
    });

    for (const c of ["email", "sms"] as const) {
      if (!chosen.includes(c) && !deliveredSet.has(c) && !channelsMap[c]) {
        channelsMap[c] = { status: "skipped", attemptedAt };
      }
    }

    const nextAttempts = record.attempts + 1;
    const deliveredChannels = [...deliveredSet];

    if (failures.length === 0) {
      await deps.save(record.id, record.venueId, {
        status: "SENT",
        attempts: nextAttempts,
        sentAt: now,
        lastError: null,
        payload: mergeNotificationDeliveryMeta(record.payload, {
          ...meta,
          channels: channelsMap,
          deliveredChannels,
          failedChannels: [],
          calendarUpdated: deliveredSet.has("email"),
          remindersReconciled,
        }),
      });
      return { outcome: "sent", deliveredChannels };
    }

    const lastError = sanitizeErrorMessage(failures[0]);
    const nextStatus: TimeUpgradeNotificationDbStatus = ctx.isFinalAttempt ? "FAILED" : "PENDING";

    // NEVER reverse the committed reservation move on provider failure/timeout.
    await deps.save(record.id, record.venueId, {
      status: nextStatus,
      attempts: nextAttempts,
      lastError,
      payload: mergeNotificationDeliveryMeta(record.payload, {
        ...meta,
        channels: channelsMap,
        deliveredChannels,
        failedChannels,
        calendarUpdated: deliveredSet.has("email"),
        remindersReconciled,
      }),
    });

    if (!ctx.isFinalAttempt) {
      throw failures[0];
    }

    return {
      outcome: "failed",
      reason: lastError,
      deliveredChannels,
      failedChannels,
    };
  });
}

export function createPrismaTimeUpgradeNoticeDeps(input: {
  sendEmail(input: TimeUpgradeEmailInput): Promise<ProviderDeliveryReceipt>;
  sendSms(input: TimeUpgradeSmsInput): Promise<ProviderDeliveryReceipt>;
  emailEnabled: boolean;
  smsEnabled: boolean;
  generateManageToken(reservationId: string, guestEmail: string): string;
  manageBaseUrl(originHost: string | null): string;
  jobs?: JobsPort;
  logger: { warn(details: object, msg: string): void };
}): TimeUpgradeNoticeDeps {
  return {
    async load(notificationId, venueId) {
      const row = await prisma.reservationTimeUpgradeNotification.findFirst({
        where: { id: notificationId, venueId },
        include: {
          reservation: {
            select: {
              id: true,
              venueId: true,
              status: true,
              date: true,
              startTime: true,
              endTime: true,
              tableId: true,
              partySize: true,
              guestName: true,
              guestEmail: true,
              guestPhone: true,
              originHost: true,
              locale: true,
              updatedAt: true,
              guest: { select: { communicationPreference: true } },
            },
          },
          venue: { select: { id: true, name: true, ianaTimezone: true, settings: true } },
        },
      });
      if (!row) return null;
      return {
        id: row.id,
        venueId: row.venueId,
        reservationId: row.reservationId,
        authorizationId: row.authorizationId,
        status: row.status,
        idempotencyKey: row.idempotencyKey,
        attempts: row.attempts,
        lastError: row.lastError,
        sentAt: row.sentAt,
        payload: row.payload,
        reservation: row.reservation
          ? {
              id: row.reservation.id,
              venueId: row.reservation.venueId,
              status: row.reservation.status,
              date: row.reservation.date,
              startTime: row.reservation.startTime,
              endTime: row.reservation.endTime,
              tableId: row.reservation.tableId,
              partySize: row.reservation.partySize,
              guestName: row.reservation.guestName,
              guestEmail: row.reservation.guestEmail,
              guestPhone: row.reservation.guestPhone,
              communicationPreference:
                (row.reservation.guest
                  ?.communicationPreference as CommunicationPreference | null) ?? null,
              originHost: row.reservation.originHost,
              locale: row.reservation.locale,
              updatedAt: row.reservation.updatedAt,
            }
          : null,
        venue: row.venue,
      };
    },
    async claim(notificationId, venueId) {
      return inVenueTransaction(prisma, venueId, async (tx) => {
        const { count } = await tx.reservationTimeUpgradeNotification.updateMany({
          where: {
            id: notificationId,
            venueId,
            OR: [
              { status: { in: ["PENDING", "FAILED"] } },
              { status: "PROCESSING", updatedAt: { lt: new Date(Date.now() - CLAIM_EXPIRY_MS) } },
            ],
          },
          data: { status: "PROCESSING" },
        });
        return count === 1;
      });
    },
    async save(notificationId, venueId, data) {
      await inVenueTransaction(prisma, venueId, async (tx) => {
        await tx.reservationTimeUpgradeNotification.updateMany({
          where: { id: notificationId, venueId },
          data: {
            status: data.status,
            ...(data.attempts !== undefined ? { attempts: data.attempts } : {}),
            lastError: data.lastError,
            ...(data.sentAt !== undefined ? { sentAt: data.sentAt } : {}),
            payload: data.payload,
          },
        });
      });
    },
    sendEmail: input.sendEmail,
    sendSms: input.sendSms,
    emailEnabled: input.emailEnabled,
    smsEnabled: input.smsEnabled,
    generateManageToken: input.generateManageToken,
    manageBaseUrl: input.manageBaseUrl,
    jobs: input.jobs,
    logger: input.logger,
  };
}
