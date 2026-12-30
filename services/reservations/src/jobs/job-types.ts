import type { ReservationEventActor } from "../services/reservation-events.js";

export const DEFAULT_QUEUE_NAME = "mbe-notifications";

export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 1000 },
} as const;

export const JOB_TYPES = {
  BOOKING_REMINDER: "booking-reminder",
  CLOSURE_NOTICE: "closure-notice",
  DAY_OF_REMINDER: "day-of-reminder",
  POST_VISIT_FEEDBACK: "post-visit-feedback",
  POST_VISIT_FOLLOWUP: "post-visit-followup",
  WAITLIST_EXPIRY: "waitlist-expiry",
  TIME_WAITLIST_EXPIRY: "time-waitlist-expiry",
  SLOT_ALERT_EXPIRY: "slot-alert-expiry",
  HOLD_EXPIRY: "hold-expiry",
  CLOSURE_REFUND: "closure-refund",
  TIME_UPGRADE_NOTICE: "time-upgrade-notice",
  BIG_TABLE_EMAIL: "big-table-email",
  EVENT_HOLD_EXPIRY: "event-hold-expiry",
  DEPARTED_PARTY: "departed-party",
} as const;

export type JobType = (typeof JOB_TYPES)[keyof typeof JOB_TYPES];

/**
 * Retry policy for one job type. A refund owes a guest money and must ride out
 * a multi-minute Stripe incident: 8 attempts backing off 5s, 10s, ... 320s
 * (~10.5 minutes in all). Permanent Stripe errors skip the wait entirely
 * (ClosureRefundPermanentError). Everything else keeps the default.
 */
const CLOSURE_REFUND_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: "exponential" as const, delay: 5000 },
} as const;

export function jobOptionsFor(
  jobType: JobType
): typeof DEFAULT_JOB_OPTIONS | typeof CLOSURE_REFUND_JOB_OPTIONS {
  // An expired event hold asks Stripe too, and waits out a payment still going through (#14341).
  // A departed party's booking settles its deposit, and nothing else would complete it (#14683).
  return jobType === JOB_TYPES.CLOSURE_REFUND ||
    jobType === JOB_TYPES.EVENT_HOLD_EXPIRY ||
    jobType === JOB_TYPES.DEPARTED_PARTY
    ? CLOSURE_REFUND_JOB_OPTIONS
    : DEFAULT_JOB_OPTIONS;
}

// JobHandlerMap (below) is `Partial<{ [K in JobType]: ... }>`, not an
// exhaustive mapped type. Adding a new entry to JOB_TYPES does NOT require
// every service's handler factory to add a stub for it — a service registers
// handlers only for the job types it actually processes. dispatchJob throws
// UnknownJobTypeError for a known JobType with no registered handler, so a
// mis-enqueued job still fails loudly (retried, then failed) instead of
// silently vanishing.

export type BigTableEmailKind =
  "confirmation" | "accepted" | "declined" | "changes-requested" | "request-declined";

/** One Big Table email (#13980). `id` is the proposal, or the request for `request-declined`. */
export interface BigTableEmailPayload {
  emailKind: BigTableEmailKind;
  venueId: string;
  id: string;
  /** Tells apart repeats of a kind that can happen again for one id (`changes-requested`). */
  round?: string;
}

export interface ReminderPayload {
  reservationId: string;
  venueId: string;
  /**
   * Channels already delivered by an earlier attempt of this job. Written back
   * via JobContext.updateData before a retry so a delivered channel is never
   * re-sent.
   */
  deliveredChannels?: ("email" | "sms")[];
}

/** Per-attempt context handed to a job handler. */
export interface JobContext {
  /** Persist a patch of new job data (shallow-merged over the current payload) for the retry. */
  updateData(patch: object): Promise<void>;
  /**
   * True when a failure now will not be retried (the last of the job's
   * attempts, or a job whose attempt count is unknown). A handler that must
   * record a terminal failure does so only when this is set.
   */
  isFinalAttempt: boolean;
}

/** Sends the automated post-visit feedback email after a COMPLETED reservation settles (#13682). */
export interface PostVisitFeedbackPayload {
  reservationId: string;
  venueId: string;
  /** Set on a Big Table event's one send, queued by whichever table's job ran first (#14214). */
  eventSend?: true;
}

export interface PostVisitFollowupPayload {
  reservationId: string;
  guestId: string;
  guestEmail: string | null;
  guestPhone: string | null;
  venueId: string;
}

export interface WaitlistExpiryPayload {
  waitlistEntryId: string;
  // guestPhone/guestEmail stay declared (optional) for forward-compatible
  // payload enrichment; nothing enqueues or reads them today.
  guestPhone?: string | null;
  guestEmail?: string | null;
  // Populated at enqueue time (services/reservations' waitlist-notifier.ts —
  // notifyTableReady, this job's one enqueue site) so the handler can run
  // inside runWithVenueContext(venueId, ...) instead of deriving the venue
  // from an RLS-protected read with no context (ADR-026 §3.3 item 7). Stays
  // optional rather than required: a job enqueued before this fix shipped is
  // already sitting in Redis without it, and BullMQ never re-serializes a
  // payload once queued. The handler (services/reservations'
  // job-worker.ts) falls back to its pre-fix behavior, with a warning log,
  // for any payload missing it. Safe to make required (and delete that
  // fallback) once one WAITLIST_EXPIRY TTL (FIVE_MINUTES_MS,
  // waitlist-notifier.ts) has elapsed post-deploy — every legacy job will
  // have drained by then.
  venueId?: string;
}

/**
 * One guest's closure notice (docs/features/venue-availability/architecture.md
 * § Jobs). The job id is `closure-notice_<outcomeId>[_reopened]` (BullMQ rejects `:` in custom ids), so a replayed
 * enqueue is a no-op while the job is queued.
 */
export interface ClosureNoticePayload {
  outcomeId: string;
  venueId: string;
  /** `reopened` is the opt-in "we've reopened" notice; default is the closure notice. */
  variant?: "closure" | "reopened";
  /** The booking starts within 6 hours: SMS and email wherever the guest has them. */
  urgent?: boolean;
}

/** Refunds the deposit behind one `ClosureOutcome` (services/closure-refund.ts). */
export interface ClosureRefundPayload {
  outcomeId: string;
  venueId: string;
}

/** Expires an unclaimed time-based waitlist offer and advances to the next waiting party (ADR-042). */
export interface TimeWaitlistExpiryPayload {
  timeWaitlistEntryId: string;
  venueId: string;
}

/** Expires an unclaimed cancellation-backfill slot alert and cascades to the next waiting subscriber (#12877). */
export interface SlotAlertExpiryPayload {
  alertId: string;
  venueId: string;
}

/** Looks at a claimed offer's hold when it runs out, so its table goes to the next guest (#14291). */
export interface HoldExpiryPayload {
  holdId: string;
  venueId: string;
}

/** Frees the tables of a Big Table event whose deposit was never paid (#14341). */
export interface EventHoldExpiryPayload {
  eventId: string;
  venueId: string;
}

/** Completes the booking of a party that left, once staff can no longer undo it (#14683). */
export interface DepartedPartyPayload {
  tableId: string;
  reservationId: string;
  venueId: string;
  /** ISO time the party's last table was cleared. */
  clearedAt: string;
  /** The booking's ISO start then: one moved since is not completed. */
  startTime: string;
  /** Who cleared it: the completion is theirs. */
  actor: ReservationEventActor;
}

/** Delivers a committed reservation time-upgrade notice and reconciles reminders/calendar (#13123). */
export interface TimeUpgradeNoticePayload {
  notificationId: string;
  venueId: string;
}

export type JobPayloadMap = {
  [JOB_TYPES.CLOSURE_NOTICE]: ClosureNoticePayload;
  [JOB_TYPES.BOOKING_REMINDER]: ReminderPayload;
  [JOB_TYPES.BIG_TABLE_EMAIL]: BigTableEmailPayload;
  [JOB_TYPES.DAY_OF_REMINDER]: ReminderPayload;
  [JOB_TYPES.POST_VISIT_FEEDBACK]: PostVisitFeedbackPayload;
  [JOB_TYPES.POST_VISIT_FOLLOWUP]: PostVisitFollowupPayload;
  [JOB_TYPES.WAITLIST_EXPIRY]: WaitlistExpiryPayload;
  [JOB_TYPES.TIME_WAITLIST_EXPIRY]: TimeWaitlistExpiryPayload;
  [JOB_TYPES.SLOT_ALERT_EXPIRY]: SlotAlertExpiryPayload;
  [JOB_TYPES.HOLD_EXPIRY]: HoldExpiryPayload;
  [JOB_TYPES.EVENT_HOLD_EXPIRY]: EventHoldExpiryPayload;
  [JOB_TYPES.DEPARTED_PARTY]: DepartedPartyPayload;
  [JOB_TYPES.CLOSURE_REFUND]: ClosureRefundPayload;
  [JOB_TYPES.TIME_UPGRADE_NOTICE]: TimeUpgradeNoticePayload;
};

export type JobHandlerMap = Partial<{
  [K in JobType]: (payload: JobPayloadMap[K], ctx: JobContext) => Promise<void>;
}>;
