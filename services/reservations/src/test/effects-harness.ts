/**
 * Effects harness for the reservation-transition suite
 * (`src/transitions/entry-points.test.ts`, maintenance run
 * reservation-transition-effects; written in PR 1, re-backed in PR 2).
 *
 * It records what a reservation transition SETS OFF — live SSE events, guest
 * messages, reminder-job operations and deposit money operations — and
 * normalizes them into one shape, `{ events, messages, jobs, depositOps }`.
 * Tests assert on that shape only, so when the effects move behind injected
 * ports (PR 2/PR 3) the harness is re-backed and the test bodies do not change.
 *
 * Each channel is recorded at the LOWEST outbound seam available today, so the
 * recording is of what would actually leave the process, not of an
 * intermediate call:
 *
 * - events:     every `change` on the single live `ReservationEventEmitter`
 *               (the instance `routes/events.ts` subscribes to), minus the
 *               `table-status:changed` deltas that route derives itself.
 * - messages:   calls on a recording `NotificationDispatcher`. Anything not
 *               listed in {@link MESSAGE_KINDS} is recorded as
 *               `unexpected:<sendMethod>` so a new message can never pass
 *               silently.
 *               It is passed as `buildApp({ notificationPort })`, so the REAL
 *               production messaging adapter (and, for the post-visit
 *               thank-you, the real `PostVisitNotifier` with its venue-flag
 *               and unsubscribe gates) runs in front of it.
 * - jobs:       a recording scheduler passed as `buildApp({ jobs })`, so the
 *               REAL effects table decides reminder timing and job ids.
 *               `scheduledJobs` is the resulting store; `seedReminders` puts a
 *               reservation's two reminders in it, as a public booking would.
 * - depositOps: money-moving calls on {@link recordingDepositService}, injected
 *               as `buildApp({ services: { depositService } })` — the one
 *               DepositService every route, the transitions verbs and the
 *               cancellation / no-show / modification services use. Reads are
 *               not recorded.
 */
import { JOB_TYPES } from "../jobs/job-types.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { ReminderPayload } from "../jobs/index.js";
import { ReservationEventEmitter, type ReservationEvent } from "../services/events.js";
import type { DepositService } from "../services/deposit.js";
import type { ReservationsAppOptions } from "../app.js";
import type { JobsPort } from "../transitions/ports.js";
import { createInMemoryPayments } from "../transitions/in-memory.js";

export interface RecordedEvent {
  type: string;
  id?: string;
}

export interface RecordedMessage {
  kind: string;
  reservationId?: string;
  guestEmail?: string;
}

export type RecordedJobOp =
  | { op: "schedule"; jobType: string; jobId: string; delayMs: number }
  | { op: "cancel"; jobId: string };

export interface RecordedDepositOp {
  op: string;
  args: unknown[];
}

export interface RecordedEffects {
  events: RecordedEvent[];
  messages: RecordedMessage[];
  jobs: RecordedJobOp[];
  depositOps: RecordedDepositOp[];
}

const MESSAGE_KINDS: Record<string, string> = {
  sendBookingConfirmation: "booking-confirmation",
  sendBookingModified: "booking-modified",
  sendBookingCancelled: "booking-cancelled",
  sendThankYouEmail: "post-visit-thank-you",
};

/** DepositService methods that can move money; reads are deliberately absent. */
type DepositMoneyOp = "refund" | "refundPartial" | "forfeit" | "apply" | "verifyCaptureCompleted";

interface ScriptedDeposit {
  id: string;
  status: string;
  [key: string]: unknown;
}

// ─── Recording DepositService (shared by the test file's vi.mock) ────────────

let currentDeposits: DepositRecorder | null = null;

interface DepositRecorder {
  ops: RecordedDepositOp[];
  deposit: ScriptedDeposit | null;
  results: Map<string, () => Promise<unknown>>;
}

function activeDeposits(): DepositRecorder {
  if (!currentDeposits) {
    throw new Error("effects-harness: createEffectsRecorder() must run before deposit calls");
  }
  return currentDeposits;
}

function recordDepositOp(op: string) {
  return async (...args: unknown[]): Promise<unknown> => {
    const recorder = activeDeposits();
    recorder.ops.push({ op, args });
    const scripted = recorder.results.get(op);
    if (scripted) return scripted();
    return { ...(recorder.deposit ?? {}), id: args[0] };
  };
}

/**
 * The injected DepositService fake (`buildApp({ services: { depositService } })`).
 * Delegates to whichever recorder {@link createEffectsRecorder} created last.
 */
type DepositMethod = (...args: unknown[]) => Promise<unknown>;

export const recordingDepositService: Record<
  "getByReservationId" | "getById" | DepositMoneyOp,
  DepositMethod
> = {
  getByReservationId: async () => activeDeposits().deposit,
  getById: async () => activeDeposits().deposit,
  refund: recordDepositOp("refund"),
  refundPartial: recordDepositOp("refundPartial"),
  forfeit: recordDepositOp("forfeit"),
  apply: recordDepositOp("apply"),
  verifyCaptureCompleted: recordDepositOp("verifyCaptureCompleted"),
};

// ─── Recorder ────────────────────────────────────────────────────────────────

export interface EffectsRecorder {
  /** Normalized effects recorded so far (live arrays). */
  effects: RecordedEffects;
  /** Spread into `buildApp(...)`; carries every recording seam. */
  appOptions: Pick<
    ReservationsAppOptions,
    "notificationPort" | "jobs" | "reservationEvents" | "services" | "payments"
  >;
  /** Reminder jobs currently scheduled, keyed by job id. */
  scheduledJobs: Map<string, { jobType: string; delayMs: number; payload: unknown }>;
  /** Put a reservation's two reminders in the store, as a public booking would. */
  seedReminders(reservationId: string, venueId: string): void;
  deposits: {
    service: typeof recordingDepositService;
    /** The deposit `getByReservationId`/`getById` return (null = no deposit). */
    seed(deposit: ScriptedDeposit | null): void;
    /** Script one money op's result (resolve or reject). */
    script(op: string, result: () => Promise<unknown>): void;
  };
  /** Wait for fire-and-forget effects to settle. */
  settle(): Promise<void>;
}

function reminderJobId(jobType: string, reservationId: string): string {
  return `${jobType}_${reservationId}`;
}

// ─── Stable singleton ports (same indirection as `recordingDepositService`
// above): each forwards to whichever recorder `createEffectsRecorder()`
// made active most recently, so a suite can `buildApp()` once in `beforeAll`
// and still get a fresh, isolated recording per test (#11356-class fix —
// avoids a cold `buildApp()` per test).

let activeRecording: {
  effects: RecordedEffects;
  scheduledJobs: EffectsRecorder["scheduledJobs"];
  movedCancelled: Set<string>;
} | null = null;

function active(): NonNullable<typeof activeRecording> {
  if (!activeRecording) {
    throw new Error("effects-harness: createEffectsRecorder() must run before recording calls");
  }
  return activeRecording;
}

const singletonReservationEvents = new ReservationEventEmitter();
singletonReservationEvents.on("change", (event: ReservationEvent) => {
  if (event.type === "table-status:changed") return;
  const data = event.data as { id?: unknown };
  active().effects.events.push({
    type: event.type,
    ...(typeof data?.id === "string" && { id: data.id }),
  });
});

const singletonNotificationPort: NotificationDispatcher = new Proxy({} as NotificationDispatcher, {
  get(_target, prop) {
    // Only `send*` members are outbound messages. Anything else (`then`,
    // Fastify's decorate-time `getter`/`setter` probe) must read as absent.
    if (typeof prop !== "string" || !prop.startsWith("send")) return undefined;
    return async (input: { reservationId?: string; guestEmail?: string } | undefined) => {
      active().effects.messages.push({
        kind: MESSAGE_KINDS[prop] ?? `unexpected:${prop}`,
        ...(input?.reservationId !== undefined && { reservationId: input.reservationId }),
        ...(input?.guestEmail !== undefined && { guestEmail: input.guestEmail }),
      });
    };
  },
});

const singletonScheduler: JobsPort = {
  async schedule(jobType, payload, delayMs, jobId) {
    const { effects, scheduledJobs, movedCancelled } = active();
    const id = jobId ?? `${jobType}:${scheduledJobs.size}`;
    movedCancelled.delete(id);
    effects.jobs.push({ op: "schedule", jobType, jobId: id, delayMs });
    scheduledJobs.set(id, { jobType, delayMs, payload });
    return id;
  },
  async cancel(jobId: string, options) {
    const { effects, scheduledJobs, movedCancelled } = active();
    effects.jobs.push({ op: "cancel", jobId });
    const removed = scheduledJobs.delete(jobId);
    if (options?.forMove) {
      if (removed) movedCancelled.add(jobId);
    } else {
      movedCancelled.delete(jobId);
    }
    return removed;
  },
  async replaceIfPresent(jobType, payload, delayMs, jobId) {
    const { effects, scheduledJobs, movedCancelled } = active();
    effects.jobs.push({ op: "cancel", jobId });
    const wasPending = scheduledJobs.delete(jobId);
    const wasMoved = movedCancelled.delete(jobId);
    if (!wasPending && !wasMoved) return false;
    effects.jobs.push({ op: "schedule", jobType, jobId, delayMs });
    scheduledJobs.set(jobId, { jobType, delayMs, payload });
    return true;
  },
};

export function createEffectsRecorder(): EffectsRecorder {
  const effects: RecordedEffects = { events: [], messages: [], jobs: [], depositOps: [] };
  const scheduledJobs: EffectsRecorder["scheduledJobs"] = new Map();
  const movedCancelled = new Set<string>();
  activeRecording = { effects, scheduledJobs, movedCancelled };

  const depositRecorder: DepositRecorder = {
    ops: effects.depositOps,
    deposit: null,
    results: new Map(),
  };
  currentDeposits = depositRecorder;

  return {
    effects,
    appOptions: {
      notificationPort: singletonNotificationPort,
      jobs: singletonScheduler,
      reservationEvents: singletonReservationEvents,
      // Inject payments alongside the deposit fake so no harness-built app
      // can fall through to a real StripeService on the placeholder key.
      payments: createInMemoryPayments(),
      services: { depositService: recordingDepositService as unknown as DepositService },
    },
    scheduledJobs,
    seedReminders(reservationId, venueId) {
      const payload: ReminderPayload = { reservationId, venueId };
      for (const jobType of [JOB_TYPES.BOOKING_REMINDER, JOB_TYPES.DAY_OF_REMINDER]) {
        scheduledJobs.set(reminderJobId(jobType, reservationId), {
          jobType,
          delayMs: 1,
          payload,
        });
      }
    },
    deposits: {
      service: recordingDepositService,
      seed(deposit) {
        depositRecorder.deposit = deposit;
      },
      script(op, result) {
        depositRecorder.results.set(op, result);
      },
    },
    async settle() {
      for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}
