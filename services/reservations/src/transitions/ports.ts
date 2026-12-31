/**
 * Ports the reservation-transitions module sets effects off through
 * (architecture.md "Interfaces & contracts"). Owned by the policy side: the
 * planner (`plan.ts`) and executor (`run.ts`) depend on these types only, and
 * the production adapters (`adapters/*`) and in-memory recorders
 * (`in-memory.ts`) implement them. Type-only imports — no Fastify, Prisma,
 * BullMQ or EventEmitter at runtime.
 */
import type { JobScheduler, PostVisitFeedbackPayload, ReminderPayload } from "../jobs/index.js";
import type { JOB_TYPES } from "../jobs/index.js";
import type { Reservation } from "@mbe/types";
import type { ReservationEvent } from "../services/events.js";
import type { StripeService } from "../services/stripe.js";

/**
 * Who triggered a cancellation. Guest self-service and staff/venue-side
 * cancels both notify the guest identically today; the distinction drives
 * deposit fee policy and is carried for observability.
 */
export type CancelInitiator = "guest" | "staff";

// ─── Messaging ───────────────────────────────────────────────────────────────

export type GuestMessage =
  | {
      kind: "booking-confirmation";
      reservation: Reservation;
      manageToken: string;
    }
  | { kind: "booking-modified"; reservation: Reservation; manageToken: string }
  | {
      kind: "booking-cancelled";
      reservation: Reservation;
      manageToken: string;
      initiator: CancelInitiator;
    }
  | { kind: "post-visit-thank-you"; reservation: Reservation };

export type GuestMessageKind = GuestMessage["kind"];

export interface MessagingPort {
  send(message: GuestMessage): Promise<void>;
}

// ─── Jobs ────────────────────────────────────────────────────────────────────

/** `cancel(jobId)` resolves `true` when a job was removed, `false` otherwise. */
export type JobsPort = Pick<JobScheduler, "schedule" | "cancel"> &
  Partial<Pick<JobScheduler, "replaceIfPresent">>;

export type ReminderJobType = typeof JOB_TYPES.BOOKING_REMINDER | typeof JOB_TYPES.DAY_OF_REMINDER;

export type JobOp =
  | {
      op: "schedule";
      jobType: ReminderJobType;
      jobId: string;
      delayMs: number;
      payload: ReminderPayload;
      /** The booking moved: remind again even if this reminder already went out. */
      rerun?: true;
    }
  | {
      op: "schedule";
      jobType: typeof JOB_TYPES.POST_VISIT_FEEDBACK;
      jobId: string;
      delayMs: number;
      payload: PostVisitFeedbackPayload;
    }
  | {
      op: "cancel";
      jobId: string;
      /**
       * True when cancelling an unsent reminder because the booking moved
       * inside its lead window: records a durable marker so a later move back
       * out restores the reminder (#15242).
       */
      forMove?: true;
    }
  | {
      op: "replace-if-present";
      jobType: ReminderJobType;
      jobId: string;
      delayMs: number;
      payload: ReminderPayload;
    };

// ─── Events ──────────────────────────────────────────────────────────────────

/** A live SSE event before the adapter stamps its timestamp. */
export type LiveEvent = ReservationEvent extends infer E
  ? E extends ReservationEvent
    ? Omit<E, "timestamp">
    : never
  : never;

export interface EventsPort {
  publish(event: LiveEvent): void;
}

// ─── Planned effects ─────────────────────────────────────────────────────────

export type Effect =
  | { port: "events"; event: LiveEvent }
  | { port: "messaging"; message: GuestMessage }
  | { port: "jobs"; op: JobOp };

/**
 * - `timing: "await"` — runs in sequence before the verb returns.
 * - `timing: "background"` — runs in one detached chain after the verb returns.
 * - `onFailure: "propagate"` — an awaited failure reaches the caller; a
 *   background failure stops the chain and is logged once.
 * - `onFailure: "log"` — the failure is logged and the next effect runs.
 */
export interface PlannedEffect {
  effect: Effect;
  timing: "await" | "background";
  onFailure: "log" | "propagate";
}

export interface EffectPorts {
  messaging: MessagingPort;
  jobs: JobsPort;
  events: EventsPort;
}

// ─── Payments ────────────────────────────────────────────────────────────────

/**
 * The Stripe operations deposits and the public deposit routes use. Production
 * is the one `StripeService` built in `buildApp`; tests inject
 * `createInMemoryPayments`. Money logic stays in `DepositService`, which
 * depends on this port (`deposit.ts` keeps `StripePort` as an alias).
 */
export type PaymentsPort = Pick<
  StripeService,
  | "createCustomer"
  | "createPaymentIntent"
  | "createSetupIntent"
  | "cancelSetupIntent"
  | "chargeOffSession"
  | "capturePaymentIntent"
  | "cancelPaymentIntent"
  | "createPartialRefund"
  | "retrievePaymentIntent"
  | "findDepositRefund"
  | "getChargeAmounts"
  | "countFailedDepositRefunds"
>;
