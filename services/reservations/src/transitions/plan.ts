/**
 * The effects table: the ONLY place that decides what a reservation
 * transition sets off — which guest messages, which reminder-job operations,
 * which live SSE events — in what order, with what timing and failure mode
 * (architecture.md "`planEffects`: the effects table").
 *
 * Pure: a transition fact and the venue's effect policy go in, an ordered list
 * of effects comes out as data. No Fastify, Prisma, Stripe, BullMQ or
 * EventEmitter. Money never appears here — deposit capture/refund stays inside
 * the domain writes (`cancelReservationWithDeposit`, `recordNoShow`), byte for
 * byte, per the 2026-10-04 ruling "money unchanged".
 */
import { JOB_TYPES } from "../jobs/job-types.js";
import type { ReminderPayload } from "../jobs/index.js";
import {
  POST_VISIT_DELAY_HOURS_DEFAULT,
  type Reservation,
  type Table,
  type UpdateReservationRequest,
} from "@mbe/types";
import type {
  CancelInitiator,
  Effect,
  GuestMessage,
  JobOp,
  LiveEvent,
  PlannedEffect,
  ReminderJobType,
} from "./ports.js";
import type { VenueEffectPolicy } from "./venue-policy.js";

export type CancelDoor = "staff-patch" | "staff-delete" | "guest-manage";
export type HoldDoor = "public-booking" | "staff-hold" | "public-hold";

export type TransitionFact =
  | {
      kind: "cancelled";
      door: CancelDoor;
      /** The reservation as it was before the cancel — what the guest is told about. */
      reservation: Reservation;
      /** The committed CANCELLED row — what live clients receive. */
      updated: Reservation;
      manageToken: string;
      initiator: CancelInitiator;
      /** One table of a Big Table event went and the event goes on: nothing to tell the guest. */
      eventContinues?: boolean;
    }
  | { kind: "no-show"; reservation: Reservation }
  | {
      kind: "staff-updated";
      before: Reservation;
      after: Reservation;
      patch: UpdateReservationRequest;
      /** Resolved delay (ms) before sending the post-visit feedback job (#13682). */
      postVisitDelayMs?: number;
    }
  | {
      kind: "guest-modified";
      before: Reservation;
      after: Reservation;
      manageToken: string;
      timeChanged: boolean;
    }
  | {
      kind: "hold-confirmed";
      door: HoldDoor;
      reservation: Reservation;
      manageToken?: string;
    }
  | {
      kind: "created";
      door: "walk-in" | "staff-create";
      reservation: Reservation;
      table?: Table;
    }
  | { kind: "attendance-confirmed"; reservation: Reservation }
  /** A venue closure cancelled the booking: guests hear through closure notices, not the cancel email. */
  | { kind: "closure-cancelled"; updated: Reservation }
  /** A venue closure moved the booking to a new start. */
  | { kind: "closure-moved"; after: Reservation };

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const TWO_HOURS_MS = 2 * HOUR_MS;
const DEFAULT_POST_VISIT_DELAY_MS = POST_VISIT_DELAY_HOURS_DEFAULT * HOUR_MS;

/** Each reminder and how long before the start it fires. */
const REMINDERS: readonly { jobType: ReminderJobType; leadMs: number }[] = [
  { jobType: JOB_TYPES.BOOKING_REMINDER, leadMs: DAY_MS },
  { jobType: JOB_TYPES.DAY_OF_REMINDER, leadMs: TWO_HOURS_MS },
];

export function reminderJobId(jobType: string, reservationId: string): string {
  return `${jobType}_${reservationId}`;
}

/**
 * BullMQ-safe idempotent job id/key for the automated post-visit feedback job
 * (#13682). Uses `_` rather than `:` because BullMQ rejects colons in custom
 * job IDs (same convention as `reminderJobId` and `timeUpgradeNoticeJobId`).
 */
export function postVisitFeedbackJobId(reservationId: string): string {
  return `post-visit_${reservationId}`;
}

// ─── Effect builders ─────────────────────────────────────────────────────────

const awaited = (effect: Effect, onFailure: PlannedEffect["onFailure"]): PlannedEffect => ({
  effect,
  timing: "await",
  onFailure,
});

const background = (effect: Effect, onFailure: PlannedEffect["onFailure"]): PlannedEffect => ({
  effect,
  timing: "background",
  onFailure,
});

const live = (event: LiveEvent): PlannedEffect => awaited({ port: "events", event }, "log");

const message = (m: GuestMessage): Effect => ({
  port: "messaging",
  message: m,
});

const job = (op: JobOp): Effect => ({ port: "jobs", op });

function reservationEvent(
  type: "reservation:created" | "reservation:updated" | "reservation:cancelled" | "hold:confirmed",
  reservation: Reservation
): LiveEvent {
  return { type, venueId: reservation.venueId ?? "", data: reservation };
}

/** All a reminder needs to know about a reservation. */
type ReminderSubject = Pick<Reservation, "id" | "venueId" | "startTime">;

function cancelReminders(reservationId: string): JobOp[] {
  return REMINDERS.map(({ jobType }) => ({
    op: "cancel" as const,
    jobId: reminderJobId(jobType, reservationId),
  }));
}

/**
 * Reminder jobs for `reservation` relative to `now` — 24h and 2h before the
 * start, each only if that moment is still in the future, and none at all
 * without a venue (the job worker needs one). Unchanged from
 * `booking-notifications.ts`.
 *
 * `replace-if-present` (D8) replaces a reminder only where one exists, and
 * cancels — never creates — one whose moment has already passed.
 */
export function buildReminderOps(
  reservation: ReminderSubject,
  now: Date,
  mode: "schedule" | "replace-if-present"
): JobOp[] {
  return reminderOps(reservation, now, mode);
}

function reminderOps(
  reservation: ReminderSubject,
  now: Date,
  mode: "schedule" | "replace-if-present",
  rerun = false
): JobOp[] {
  const { id, venueId, startTime } = reservation;
  if (!venueId) return [];
  const payload: ReminderPayload = { reservationId: id, venueId };
  const untilStart = new Date(startTime).getTime() - now.getTime();
  return REMINDERS.flatMap(({ jobType, leadMs }): JobOp[] => {
    const jobId = reminderJobId(jobType, id);
    const delayMs = untilStart - leadMs;
    if (delayMs > 0) {
      const op = { op: mode, jobType, jobId, delayMs, payload };
      return [rerun && mode === "schedule" ? { ...op, op: mode, rerun: true } : op];
    }
    return mode === "replace-if-present" ? [{ op: "cancel", jobId }] : [];
  });
}

/** The booking-confirmation email followed by its reminders, one background chain. */
function confirmationChain(
  reservation: Reservation,
  manageToken: string,
  now: Date,
  moved = false
): PlannedEffect[] {
  return [
    background(message({ kind: "booking-confirmation", reservation, manageToken }), "propagate"),
    ...reminderOps(reservation, now, "schedule", moved).map((op) =>
      background(job(op), "propagate")
    ),
  ];
}

/**
 * The legacy `public-booking` door sends the confirmation and schedules both
 * reminders. The widget's `public-hold` door (#6713) sends the confirmation
 * only: reminders are a separate concern (they need Redis) and stay unwired
 * there. No manage token (phone-only guest) means no email to send.
 */
function holdConfirmedMessages(
  fact: Extract<TransitionFact, { kind: "hold-confirmed" }>,
  now: Date
): PlannedEffect[] {
  if (fact.manageToken === undefined) return [];
  if (fact.door === "public-booking") {
    return confirmationChain(fact.reservation, fact.manageToken, now);
  }
  if (fact.door === "public-hold") {
    return [
      background(
        message({
          kind: "booking-confirmation",
          reservation: fact.reservation,
          manageToken: fact.manageToken,
        }),
        "propagate"
      ),
    ];
  }
  return [];
}

function isStaffTimeChange(patch: UpdateReservationRequest): boolean {
  return patch.date !== undefined || patch.startTime !== undefined || patch.endTime !== undefined;
}

// ─── The table ───────────────────────────────────────────────────────────────

function planForFact(fact: TransitionFact, now: Date): PlannedEffect[] {
  switch (fact.kind) {
    case "cancelled":
      return [
        ...cancelReminders(fact.reservation.id).map((op) => awaited(job(op), "log")),
        ...(fact.eventContinues
          ? []
          : [
              awaited(
                message({
                  kind: "booking-cancelled",
                  // What the guest is told is the pre-cancel booking, but the calendar
                  // SEQUENCE derives from updatedAt, so the cancel must carry the
                  // committed row's — else it ties the last modify and is ignored.
                  reservation: { ...fact.reservation, updatedAt: fact.updated.updatedAt },
                  manageToken: fact.manageToken,
                  initiator: fact.initiator,
                }),
                "propagate"
              ),
            ]),
        live(reservationEvent("reservation:cancelled", fact.updated)),
      ];

    case "no-show":
      return [live(reservationEvent("reservation:updated", fact.reservation))];

    case "staff-updated":
      return [
        ...(fact.patch.status === "COMPLETED" && fact.after.venueId
          ? [
              background(
                job({
                  op: "schedule",
                  jobType: JOB_TYPES.POST_VISIT_FEEDBACK,
                  jobId: postVisitFeedbackJobId(fact.after.id),
                  delayMs: fact.postVisitDelayMs ?? DEFAULT_POST_VISIT_DELAY_MS,
                  payload: {
                    reservationId: fact.after.id,
                    venueId: fact.after.venueId,
                  },
                }),
                "log"
              ),
            ]
          : []),
        ...(isStaffTimeChange(fact.patch)
          ? reminderOps(fact.after, now, "replace-if-present").map((op) =>
              background(job(op), "log")
            )
          : []),
        live(reservationEvent("reservation:updated", fact.after)),
      ];

    case "guest-modified":
      return [
        ...(fact.timeChanged
          ? [
              ...cancelReminders(fact.after.id).map((op) => background(job(op), "log")),
              ...confirmationChain(fact.after, fact.manageToken, now, true),
            ]
          : []),
        awaited(
          message({
            kind: "booking-modified",
            reservation: fact.after,
            manageToken: fact.manageToken,
          }),
          "log"
        ),
        live(reservationEvent("reservation:updated", fact.after)),
      ];

    case "hold-confirmed":
      return [
        ...holdConfirmedMessages(fact, now),
        live(reservationEvent("hold:confirmed", fact.reservation)),
      ];

    case "created":
      return [
        live(reservationEvent("reservation:created", fact.reservation)),
        ...(fact.door === "walk-in" && fact.table
          ? [
              live({
                type: "table:updated",
                venueId: fact.table.venueId ?? "",
                data: fact.table,
              }),
            ]
          : []),
      ];

    case "attendance-confirmed":
      return [live(reservationEvent("reservation:updated", fact.reservation))];

    case "closure-cancelled":
      return [
        ...cancelReminders(fact.updated.id).map((op) => awaited(job(op), "log")),
        live(reservationEvent("reservation:cancelled", fact.updated)),
      ];

    case "closure-moved":
      return [
        ...reminderOps(fact.after, now, "replace-if-present").map((op) =>
          background(job(op), "log")
        ),
        live(reservationEvent("reservation:updated", fact.after)),
      ];
  }
}

/**
 * Plans the effects of one committed transition. `policy.outbound ===
 * "suppressed"` drops every guest message and reminder job; live events
 * always fire. Payments never appear — money stays inside the domain writes.
 */
export function planEffects(
  fact: TransitionFact,
  policy: VenueEffectPolicy,
  now: Date
): PlannedEffect[] {
  const planned = planForFact(fact, now);
  if (policy.outbound === "live") return planned;
  return planned.filter(({ effect }) => effect.port === "events");
}
