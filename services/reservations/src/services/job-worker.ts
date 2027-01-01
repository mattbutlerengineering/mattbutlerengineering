import type { FastifyBaseLogger } from "fastify";
import { UnrecoverableError } from "bullmq";
import { JobWorker, JOB_TYPES } from "../jobs/index.js";
import type {
  ClosureRefundPayload,
  JobContext,
  JobHandlerMap,
  PostVisitFeedbackPayload,
  ReminderPayload,
  SlotAlertExpiryPayload,
  DepartedPartyPayload,
  EventHoldExpiryPayload,
  HoldExpiryPayload,
  TimeUpgradeNoticePayload,
  TimeWaitlistExpiryPayload,
  WaitlistExpiryPayload,
} from "../jobs/index.js";
import { InvalidRecipientError, PartialDeliveryError } from "../notifications/index.js";
import type {
  BookingNotificationInput,
  ReminderChannel,
  ReminderOptions,
} from "../notifications/index.js";
import type { CommunicationPreference, Reservation, Venue } from "@mbe/types";
import type { PrismaClient } from "../generated/prisma/index.js";
import { ClosureRefundPermanentError } from "./closure-refund.js";
import { canContact, resolveChannel } from "./contact-policy.js";
import type { BigTableEmailJobs } from "./big-table-email-job.js";
import { createClosureNoticeHandler, type ClosureNoticeDeps } from "./closure-notice.js";
import { formatVisitDateInTimezone, type PostVisitNotifier } from "./post-visit-notifier.js";
import { PostgresJobWorker } from "./postgres-job-worker.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { firstNameOf } from "./first-name.js";
import { venueAddressLine } from "./night-of-venue.js";

const LIVE_REMINDER_STATUSES: ReadonlySet<Reservation["status"]> = new Set([
  "PENDING",
  "CONFIRMED",
]);

/**
 * Minimal slice of NotificationDispatcher the reminder handlers depend on.
 * Kept narrow so tests can inject a fake without a Resend/Twilio client.
 */
export interface ReminderDispatcher {
  sendBookingReminder(
    input: BookingNotificationInput,
    preference: CommunicationPreference,
    options?: ReminderOptions
  ): Promise<void>;
}

/**
 * Narrow logger shape the WAITLIST_EXPIRY legacy-payload fallback needs —
 * satisfied by `FastifyBaseLogger`, mirroring `RlsTripwireLogger`
 * (`./rls-context-mode.ts`).
 */
export interface JobWorkerLogger {
  warn(details: object, msg: string): void;
}

export interface ReservationJobHandlerDeps {
  /** Finder: load the reservation the reminder targets. */
  getReservation(id: string): Promise<Reservation | null>;
  /** Finder: load the venue for reminder content. */
  getVenue(id: string): Promise<Venue | null>;
  /** Dispatcher: sends the booking reminder over the guest's channel(s). */
  dispatcher: ReminderDispatcher;
  /** Big Table (#14201): sends the event's reminder and returns true for an anchor reservation. */
  sendEventReminder?: BigTableEmailJobs["sendEventReminder"];
  /** Big Table (#14214): queues the event's one post-visit send and returns true for its tables. */
  deferEventThankYou?: BigTableEmailJobs["deferEventThankYou"];
  /** Big Table emails (#14200, #14202). */
  handleBigTableEmail?: BigTableEmailJobs["handle"];
  /** Signs a fresh manage-token so the reminder carries a working manage link. */
  generateManageToken(reservationId: string, guestEmail: string): string;
  /** Waitlist re-notify path — expires the entry and notifies the next guest. */
  handleWaitlistExpiry(input: { waitlistEntryId: string }): Promise<void>;
  /** Time-based waitlist offer expiry — expires the offer and advances to the next eligible party. */
  handleTimeWaitlistExpiry?(input: TimeWaitlistExpiryPayload): Promise<void>;
  /** Cancellation-backfill slot alert expiry — expires the alert and cascades to the next waiting subscriber (#12877). */
  handleSlotAlertExpiry?(input: SlotAlertExpiryPayload): Promise<void>;
  /** Looks at a claimed offer's hold when it runs out (#14291). */
  handleHoldExpiry?(input: HoldExpiryPayload): Promise<void>;
  /** Frees the tables of a Big Table event whose deposit was never paid (#14341). */
  handleEventHoldExpiry?(input: EventHoldExpiryPayload): Promise<void>;
  /** Completes the booking of a party whose tables were cleared (#14683). */
  completeDepartedParty?(input: DepartedPartyPayload): Promise<void>;
  /** Committed time-upgrade notice delivery + reminder/calendar reconciliation (#13123). */
  handleTimeUpgradeNotice?(
    input: TimeUpgradeNoticePayload,
    opts: { isFinalAttempt: boolean }
  ): Promise<void>;
  /** CLOSURE_NOTICE delivery; the job type is registered only when given. */
  closureNotice?: ClosureNoticeDeps;
  /** POST_VISIT_FEEDBACK delivery; the job type is registered only when given (#13682). */
  postVisitNotifier?: PostVisitNotifier;
  /** Logs the WAITLIST_EXPIRY legacy-payload fallback (see handleWaitlistExpiryJob below). */
  logger: JobWorkerLogger;
  /** Settles one closure outcome's deposit (closure-refund.ts). Absent = CLOSURE_REFUND is unhandled. */
  runClosureRefund?: (
    payload: ClosureRefundPayload,
    opts: { isFinalAttempt: boolean }
  ) => Promise<void>;
}

/**
 * Composes the reservations JobHandlerMap from existing finder + dispatcher
 * logic. BOOKING_REMINDER and DAY_OF_REMINDER share the reminder-delivery
 * path (load reservation + venue → send via preference); WAITLIST_EXPIRY
 * reaches the existing handleExpiry re-notify-next-guest path. JobHandlerMap
 * is partial, so only the job types this service actually handles are
 * declared here — dispatchJob throws UnknownJobTypeError for any other job
 * type routed to this worker, so a mis-enqueued job still fails loudly.
 *
 * `deliverReminder` runs its whole body inside `runWithVenueContext(payload.venueId,
 * …)` (ADR-026 §3.3 item 7). This BullMQ consumer has no HTTP request, so
 * `getCurrentVenueId()` would otherwise be `null` and every RLS-scoped Prisma
 * query the two finders issue would silently return zero rows once
 * `FORCE ROW LEVEL SECURITY` lands — no error, no retry, no log line.
 * `ReminderPayload` (`jobs/job-types.ts`) already declares `venueId` required, so the
 * venue is in hand at dispatch; this is simply the same
 * `runWithVenueContext(venueId, …)` convention `../routes/deposits.ts` already
 * uses, applied to the job-worker call site. `handleWaitlistExpiryJob` closes
 * the other half of item 7 the same way, wrapping `deps.handleWaitlistExpiry`
 * whenever `payload.venueId` is present; see its own doc comment for the
 * legacy-payload fallback.
 */
export function createReservationJobHandlers(deps: ReservationJobHandlerDeps): JobHandlerMap {
  async function deliverReminder(
    payload: ReminderPayload,
    ctx: JobContext,
    kind: typeof JOB_TYPES.BOOKING_REMINDER | typeof JOB_TYPES.DAY_OF_REMINDER
  ): Promise<void> {
    return runWithVenueContext(payload.venueId, async () => {
      const reservation = await deps.getReservation(payload.reservationId);
      // Only a live booking (PENDING or CONFIRMED) is reminded: a venue-cancelled
      // (closure) one must not be.
      if (!reservation || !LIVE_REMINDER_STATUSES.has(reservation.status)) return;

      const venue = await deps.getVenue(payload.venueId);
      // No email or missing venue → nothing deliverable; return (no retry).
      if (!reservation.guestEmail || !venue) return;
      // An event's reminder names the whole party and carries no one-table manage link.
      if (await deps.sendEventReminder?.(reservation, venue, kind)) return;

      const preference = resolveChannel(
        reservation.guest?.communicationPreference as CommunicationPreference | null
      );

      // `reminderEmailEnabled` governs email reminders only (unset means on).
      // SMS reminders still deliver when the guest opted into SMS and has a phone.
      const reminderEmailDisabled = venue.settings?.reminderEmailEnabled === false;
      const canSendSms =
        (preference === "sms_only" || preference === "both") &&
        Boolean(reservation.guestPhone?.trim());
      if (reminderEmailDisabled && !canSendSms) return;

      const input: BookingNotificationInput = {
        reservationId: reservation.id,
        date: reservation.date,
        startTime: reservation.startTime,
        endTime: reservation.endTime,
        partySize: reservation.partySize,
        guestName: reservation.guestName,
        guestEmail: reservation.guestEmail,
        guestPhone: reservation.guestPhone ?? null,
        specialRequests: reservation.notes ?? null,
        venueName: venue.name,
        venueTimezone: venue.ianaTimezone,
        venueAddress: venueAddressLine(venue.settings),
        updatedAt: reservation.updatedAt,
        manageToken: deps.generateManageToken(reservation.id, reservation.guestEmail),
        originHost: reservation.originHost ?? null,
        locale: reservation.locale,
      };

      // Dispatcher failures propagate so BullMQ retries per the queue policy.
      // Channels delivered by an earlier attempt are skipped; on a partial
      // delivery the delivered channels are persisted on the job before the
      // rethrow, so the retry sends only what is still undelivered.
      const alreadyDelivered: ReminderChannel[] = payload.deliveredChannels ?? [];
      const skipChannels: ReminderChannel[] = reminderEmailDisabled
        ? [...new Set<ReminderChannel>([...alreadyDelivered, "email"])]
        : alreadyDelivered;
      try {
        await deps.dispatcher.sendBookingReminder(input, preference, {
          skipChannels,
        });
      } catch (err) {
        if (err instanceof PartialDeliveryError) {
          await ctx.updateData({
            deliveredChannels: [...new Set([...alreadyDelivered, ...err.deliveredChannels])],
          });
        }
        if (err instanceof InvalidRecipientError) {
          // The provider refused the address itself; every retry would fail the same way.
          deps.logger.warn(
            { reservationId: payload.reservationId, venueId: payload.venueId },
            "Reminder not sent: provider rejected the recipient address; not retrying"
          );
          throw Object.assign(new UnrecoverableError(err.message), { cause: err });
        }
        throw err;
      }
    });
  }

  /**
   * WAITLIST_EXPIRY runs inside `runWithVenueContext(payload.venueId, …)`
   * exactly like `deliverReminder` above, closing the other half of ADR-026
   * §3.3 item 7. `payload.venueId` is populated at the job's one enqueue
   * site (`waitlist-notifier.ts`'s `notifyTableReady`) — see
   * `WaitlistExpiryPayload` (`jobs/job-types.ts`) for why it stays optional rather
   * than required: a job enqueued before this fix shipped is already
   * sitting in Redis without it, and BullMQ never re-serializes a payload
   * once queued. For that legacy case, fall back to the pre-fix behavior
   * (no venue context) and log a warning naming the job and entry id,
   * rather than inventing a cross-venue lookup — safe to delete once one
   * WAITLIST_EXPIRY TTL (FIVE_MINUTES_MS, waitlist-notifier.ts) has elapsed
   * post-deploy.
   */
  async function handleWaitlistExpiryJob(payload: WaitlistExpiryPayload): Promise<void> {
    if (payload.venueId) {
      return runWithVenueContext(payload.venueId, () =>
        deps.handleWaitlistExpiry({ waitlistEntryId: payload.waitlistEntryId })
      );
    }

    deps.logger.warn(
      { jobType: JOB_TYPES.WAITLIST_EXPIRY, waitlistEntryId: payload.waitlistEntryId },
      "WAITLIST_EXPIRY job has no venueId (legacy payload enqueued before the venue-context fix) — running without RLS venue context"
    );
    return deps.handleWaitlistExpiry({ waitlistEntryId: payload.waitlistEntryId });
  }

  /**
   * CLOSURE_REFUND runs inside `runWithVenueContext(payload.venueId, …)` (the
   * deposit, outcome and reservation reads and CASes are RLS-scoped). A
   * permanent failure becomes an UnrecoverableError so BullMQ does not retry it.
   */
  const { runClosureRefund } = deps;
  async function closureRefundJob(payload: ClosureRefundPayload, ctx: JobContext): Promise<void> {
    if (!runClosureRefund) return;
    return runWithVenueContext(payload.venueId, async () => {
      try {
        await runClosureRefund(payload, { isFinalAttempt: ctx.isFinalAttempt });
      } catch (err) {
        if (err instanceof ClosureRefundPermanentError) throw new UnrecoverableError(err.message);
        throw err;
      }
    });
  }

  const {
    handleTimeWaitlistExpiry,
    handleSlotAlertExpiry,
    handleHoldExpiry,
    handleEventHoldExpiry,
    completeDepartedParty,
    handleTimeUpgradeNotice,
    postVisitNotifier,
  } = deps;
  async function handlePostVisitFeedbackJob(payload: PostVisitFeedbackPayload): Promise<void> {
    if (!postVisitNotifier) return;
    return runWithVenueContext(payload.venueId, async () => {
      const reservation = await deps.getReservation(payload.reservationId);
      // Re-check status at execution time: reverted, cancelled, or missing bookings never send.
      if (!reservation || reservation.status !== "COMPLETED") return;

      // Walk-in or missing email: skip cleanly without throwing or retrying.
      if (!reservation.guestEmail?.trim()) return;

      const venue = await deps.getVenue(payload.venueId);
      if (!venue) return;

      const settings = (venue.settings ?? {}) as Record<string, unknown>;
      const venuePostVisitEmailEnabled = Boolean(settings.postVisitEmailEnabled);
      if (!venuePostVisitEmailEnabled) return;

      const communicationPreference =
        (reservation.guest?.communicationPreference as CommunicationPreference | null) ?? null;
      const unsubscribed = Boolean(reservation.guest?.unsubscribed);
      if (!canContact({ unsubscribed, communicationPreference }, "marketing")) return;
      // Last gate, so a table that cannot send never takes the event's one send.
      if (!payload.eventSend && (await deps.deferEventThankYou?.(reservation))) return;

      const visitDate = formatVisitDateInTimezone(
        reservation.startTime,
        venue.ianaTimezone,
        reservation.date
      );
      const rawFeedbackUrl = settings.feedbackUrl;
      const feedbackUrl =
        typeof rawFeedbackUrl === "string" && rawFeedbackUrl.trim() ? rawFeedbackUrl : null;

      await postVisitNotifier.sendPostVisitEmail({
        reservationId: reservation.id,
        guestId: reservation.guestId ?? null,
        guestEmail: reservation.guestEmail,
        guestFirstName: firstNameOf(reservation.guestName),
        unsubscribed,
        communicationPreference,
        venueName: venue.name,
        venueSlug: venue.slug ?? null,
        originHost: reservation.originHost ?? null,
        locale: reservation.locale,
        venuePostVisitEmailEnabled,
        visitDate,
        feedbackUrl,
      });
    });
  }

  async function handleTimeWaitlistExpiryJob(payload: TimeWaitlistExpiryPayload): Promise<void> {
    if (!handleTimeWaitlistExpiry) return;
    return runWithVenueContext(payload.venueId, () => handleTimeWaitlistExpiry(payload));
  }

  async function handleSlotAlertExpiryJob(payload: SlotAlertExpiryPayload): Promise<void> {
    if (!handleSlotAlertExpiry) return;
    return runWithVenueContext(payload.venueId, () => handleSlotAlertExpiry(payload));
  }

  async function handleTimeUpgradeNoticeJob(
    payload: TimeUpgradeNoticePayload,
    ctx: JobContext
  ): Promise<void> {
    if (!handleTimeUpgradeNotice) return;
    return runWithVenueContext(payload.venueId, () =>
      handleTimeUpgradeNotice(payload, { isFinalAttempt: ctx.isFinalAttempt })
    );
  }

  return {
    [JOB_TYPES.BOOKING_REMINDER]: (payload, ctx) =>
      deliverReminder(payload, ctx, JOB_TYPES.BOOKING_REMINDER),
    ...(deps.handleBigTableEmail ? { [JOB_TYPES.BIG_TABLE_EMAIL]: deps.handleBigTableEmail } : {}),
    [JOB_TYPES.DAY_OF_REMINDER]: (payload, ctx) =>
      deliverReminder(payload, ctx, JOB_TYPES.DAY_OF_REMINDER),
    [JOB_TYPES.WAITLIST_EXPIRY]: handleWaitlistExpiryJob,
    ...(postVisitNotifier ? { [JOB_TYPES.POST_VISIT_FEEDBACK]: handlePostVisitFeedbackJob } : {}),
    ...(handleTimeWaitlistExpiry
      ? { [JOB_TYPES.TIME_WAITLIST_EXPIRY]: handleTimeWaitlistExpiryJob }
      : {}),
    ...(handleSlotAlertExpiry ? { [JOB_TYPES.SLOT_ALERT_EXPIRY]: handleSlotAlertExpiryJob } : {}),
    ...(handleEventHoldExpiry
      ? {
          [JOB_TYPES.EVENT_HOLD_EXPIRY]: (payload: EventHoldExpiryPayload) =>
            runWithVenueContext(payload.venueId, () => handleEventHoldExpiry(payload)),
        }
      : {}),
    ...(completeDepartedParty
      ? {
          [JOB_TYPES.DEPARTED_PARTY]: (payload: DepartedPartyPayload) =>
            runWithVenueContext(payload.venueId, () => completeDepartedParty(payload)),
        }
      : {}),
    ...(handleHoldExpiry
      ? {
          [JOB_TYPES.HOLD_EXPIRY]: (payload: HoldExpiryPayload) =>
            runWithVenueContext(payload.venueId, () => handleHoldExpiry(payload)),
        }
      : {}),
    ...(handleTimeUpgradeNotice
      ? { [JOB_TYPES.TIME_UPGRADE_NOTICE]: handleTimeUpgradeNoticeJob }
      : {}),
    ...(deps.closureNotice
      ? { [JOB_TYPES.CLOSURE_NOTICE]: createClosureNoticeHandler(deps.closureNotice) }
      : {}),
    ...(runClosureRefund ? { [JOB_TYPES.CLOSURE_REFUND]: closureRefundJob } : {}),
  };
}

export type ReservationJobWorkerConfig =
  | {
      redisUrl: string;
      handlers: JobHandlerMap;
      queueName?: string;
    }
  | {
      redisUrl: null;
      prisma: PrismaClient;
      handlers: JobHandlerMap;
      workerId?: string;
      pollIntervalMs?: number;
      batchSize?: number;
      leaseMs?: number;
    };

export interface ReservationJobRuntime {
  /** Constructs and starts the in-process worker (begins consuming jobs). */
  start(log: FastifyBaseLogger): void;
  /** Gracefully stops the worker (awaits any in-flight Postgres poll tick or closes Redis). */
  stop(): Promise<void>;
}

/**
 * Wraps either BullMQ `JobWorker` (when `redisUrl` is configured) or
 * `PostgresJobWorker` (when `redisUrl` is null, #13681) with a start/stop
 * lifecycle so worker construction is deferred out of buildApp, keeping app
 * construction side-effect-free. Mirrors createLapsedGuestMonitor's
 * onReady/onClose wiring.
 */
export function createReservationJobWorker(
  config: ReservationJobWorkerConfig
): ReservationJobRuntime {
  if (config.redisUrl === null) {
    let worker: PostgresJobWorker | null = null;

    return {
      start(log: FastifyBaseLogger): void {
        if (worker) return;
        worker = new PostgresJobWorker({
          prisma: config.prisma,
          handlers: config.handlers,
          logger: log,
          ...(config.workerId !== undefined ? { workerId: config.workerId } : {}),
          ...(config.pollIntervalMs !== undefined ? { pollIntervalMs: config.pollIntervalMs } : {}),
          ...(config.batchSize !== undefined ? { batchSize: config.batchSize } : {}),
          ...(config.leaseMs !== undefined ? { leaseMs: config.leaseMs } : {}),
        });
        worker.start();
        log.info("reservations postgres job worker started");
      },

      async stop(): Promise<void> {
        if (!worker) return;
        const active = worker;
        await active.stop();
        if (worker === active) worker = null;
      },
    };
  }

  let worker: JobWorker | null = null;

  return {
    start(log: FastifyBaseLogger): void {
      if (worker) return;
      worker = new JobWorker({
        redisUrl: config.redisUrl,
        handlers: config.handlers,
        logger: log,
        ...(config.queueName !== undefined ? { queueName: config.queueName } : {}),
      });
      log.info("reservations job worker started");
    },

    async stop(): Promise<void> {
      if (!worker) return;
      const active = worker;
      await active.close();
      if (worker === active) worker = null;
    },
  };
}
