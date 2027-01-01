/**
 * Wiring test for the reservations in-process JobWorker (issue #3078).
 *
 * Proves the enqueue → dequeue → deliver pipeline: a job of each load-bearing
 * type (BOOKING_REMINDER, DAY_OF_REMINDER, WAITLIST_EXPIRY) is scheduled, then
 * dequeued and routed through the reservations JobHandlerMap to the real
 * dispatcher / waitlist re-notify path.
 *
 * The jobs module is partially mocked at the import boundary: JOB_TYPES and the real
 * dispatchJob routing are kept, while JobScheduler / JobWorker become fakes so
 * no Redis is needed. The FakeWorker captures the processor (dispatchJob bound
 * to the handler map) exactly as the real worker wires it, so firing a captured
 * job exercises the genuine dequeue → dispatch → handler path.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { Reservation, Venue } from "@mbe/types";
import { UnrecoverableError } from "bullmq";
import { InvalidRecipientError, PartialDeliveryError } from "../notifications/index.js";
import { ClosureRefundPermanentError } from "./closure-refund.js";

interface JobsModuleShape {
  dispatchJob(handlers: unknown, job: { name: string; data: unknown }): Promise<void>;
  JOB_TYPES: Record<string, string>;
}

const bus = vi.hoisted(() => ({
  scheduled: [] as Array<{ type: string; payload: unknown; delayMs: number; jobId?: string }>,
  processor: null as
    | ((job: {
        name: string;
        data: unknown;
        updateData?: (d: never) => Promise<void>;
      }) => Promise<void>)
    | null,
  schedulerClosed: false,
  workerClosed: false,
}));

vi.mock("../jobs/index.js", async (importOriginal) => {
  const actual = (await importOriginal()) as JobsModuleShape & Record<string, unknown>;

  class FakeScheduler {
    async schedule(
      type: string,
      payload: unknown,
      delayMs: number,
      jobId?: string
    ): Promise<string> {
      bus.scheduled.push({ type, payload, delayMs, jobId });
      return jobId ?? "job_1";
    }
    async close(): Promise<void> {
      bus.schedulerClosed = true;
    }
  }

  class FakeWorker {
    constructor(config: { handlers: unknown }) {
      // Mirror the real worker: process a dequeued job via dispatchJob.
      bus.processor = (job) => actual.dispatchJob(config.handlers, job);
    }
    async close(): Promise<void> {
      bus.workerClosed = true;
    }
  }

  return { ...actual, JobScheduler: FakeScheduler, JobWorker: FakeWorker };
});

import {
  JobScheduler,
  JobWorker,
  JOB_TYPES,
  dispatchJob,
  UnknownJobTypeError,
} from "../jobs/index.js";
import type { ReminderPayload, WaitlistExpiryPayload } from "../jobs/index.js";
import { createReservationJobHandlers, createReservationJobWorker } from "./job-worker.js";
import { PostgresJobWorker, type ScheduledJobRow } from "./postgres-job-worker.js";
import type { PrismaClient } from "../generated/prisma/index.js";
import type { ClosureNoticeDeps, NoticeOutcome } from "./closure-notice.js";
import { getCurrentVenueId } from "./venue-context-store.js";

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res_1",
    date: "2026-07-10",
    startTime: "2026-07-10T19:00:00Z",
    endTime: "2026-07-10T21:00:00Z",
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Jane",
    guestEmail: "jane@example.com",
    guestPhone: "+15551230000",
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "t_1",
    guest: { visitCount: 2, communicationPreference: "both" },
    venueId: "venue_1",
    createdAt: "2026-07-01T00:00:00Z",
    updatedAt: "2026-07-01T00:00:00Z",
    ...overrides,
  } as Reservation;
}

function makeVenue(): Venue {
  return {
    id: "venue_1",
    name: "The Oak Table",
    ianaTimezone: "America/Los_Angeles",
  } as Venue;
}

function makeDeps() {
  return {
    getReservation: vi.fn().mockResolvedValue(makeReservation()),
    getVenue: vi.fn().mockResolvedValue(makeVenue()),
    dispatcher: { sendBookingReminder: vi.fn().mockResolvedValue(undefined) },
    generateManageToken: vi.fn().mockReturnValue("tok_1"),
    handleWaitlistExpiry: vi.fn().mockResolvedValue(undefined),
    logger: { warn: vi.fn() },
  };
}

const reminderPayload: ReminderPayload = {
  reservationId: "res_1",
  venueId: "venue_1",
};

beforeEach(() => {
  vi.clearAllMocks();
  bus.scheduled = [];
  bus.processor = null;
  bus.schedulerClosed = false;
  bus.workerClosed = false;
});

describe("reservations JobWorker wiring — schedule → dequeue → deliver", () => {
  it("BOOKING_REMINDER: enqueued job is dequeued and delivers via the dispatcher", async () => {
    const deps = makeDeps();
    const scheduler = new JobScheduler({ redisUrl: "redis://localhost:6379" });
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await scheduler.schedule(
      JOB_TYPES.BOOKING_REMINDER,
      reminderPayload,
      1000,
      `${JOB_TYPES.BOOKING_REMINDER}:res_1`
    );
    expect(bus.scheduled).toContainEqual(
      expect.objectContaining({ type: JOB_TYPES.BOOKING_REMINDER, payload: reminderPayload })
    );

    expect(bus.processor).not.toBeNull();
    await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

    expect(deps.getReservation).toHaveBeenCalledWith("res_1");
    expect(deps.getVenue).toHaveBeenCalledWith("venue_1");
    expect(deps.generateManageToken).toHaveBeenCalledWith("res_1", "jane@example.com");
    expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledOnce();
    const reminderCall = deps.dispatcher.sendBookingReminder.mock.calls[0];
    if (!reminderCall) throw new Error("expected a sendBookingReminder call");
    const [input, preference] = reminderCall;
    expect(input).toMatchObject({
      reservationId: "res_1",
      guestEmail: "jane@example.com",
      venueName: "The Oak Table",
      venueTimezone: "America/Los_Angeles",
      manageToken: "tok_1",
      partySize: 4,
    });
    expect(preference).toBe("both");

    await scheduler.close();
    expect(bus.schedulerClosed).toBe(true);
  });

  // #7892: the reminder email brands by the host the booking came from.
  it("BOOKING_REMINDER: carries the language the guest booked in (#14727)", async () => {
    const deps = makeDeps();
    deps.getReservation.mockResolvedValue(makeReservation({ locale: "es-MX" }));
    const handlers = createReservationJobHandlers(deps);

    await handlers[JOB_TYPES.BOOKING_REMINDER]!(reminderPayload, {
      updateData: vi.fn(),
      isFinalAttempt: false,
    });

    const [input] = deps.dispatcher.sendBookingReminder.mock.calls[0]!;
    expect(input.locale).toBe("es-MX");
  });

  it("BOOKING_REMINDER: carries the reservation's originHost", async () => {
    const deps = makeDeps();
    deps.getReservation.mockResolvedValue(makeReservation({ originHost: "eat-sheet.com" }));
    const handlers = createReservationJobHandlers(deps);

    await handlers[JOB_TYPES.BOOKING_REMINDER]!(reminderPayload, {
      updateData: vi.fn(),
      isFinalAttempt: false,
    });

    expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledOnce();
    const [input] = deps.dispatcher.sendBookingReminder.mock.calls[0]!;
    expect(input.originHost).toBe("eat-sheet.com");
  });

  it("BOOKING_REMINDER: an event's anchor is reminded as the event, not as one table (#14201)", async () => {
    const deps = makeDeps();
    const sendEventReminder = vi.fn().mockResolvedValue(true);
    const handlers = createReservationJobHandlers({ ...deps, sendEventReminder });

    await handlers[JOB_TYPES.BOOKING_REMINDER]!(reminderPayload, {
      updateData: vi.fn(),
      isFinalAttempt: false,
    });

    expect(sendEventReminder).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.anything(),
      JOB_TYPES.BOOKING_REMINDER
    );
    expect(deps.dispatcher.sendBookingReminder).not.toHaveBeenCalled();
  });

  it("BOOKING_REMINDER: originHost is null for a booking with no origin", async () => {
    const deps = makeDeps();
    const handlers = createReservationJobHandlers(deps);

    await handlers[JOB_TYPES.BOOKING_REMINDER]!(reminderPayload, {
      updateData: vi.fn(),
      isFinalAttempt: false,
    });

    const [input] = deps.dispatcher.sendBookingReminder.mock.calls[0]!;
    expect(input.originHost).toBeNull();
  });

  it("DAY_OF_REMINDER: enqueued job is dequeued and delivers via the dispatcher", async () => {
    const deps = makeDeps();
    const scheduler = new JobScheduler({ redisUrl: "redis://localhost:6379" });
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await scheduler.schedule(
      JOB_TYPES.DAY_OF_REMINDER,
      reminderPayload,
      1000,
      `${JOB_TYPES.DAY_OF_REMINDER}:res_1`
    );
    expect(bus.scheduled).toContainEqual(
      expect.objectContaining({ type: JOB_TYPES.DAY_OF_REMINDER })
    );

    await bus.processor!({ name: JOB_TYPES.DAY_OF_REMINDER, data: reminderPayload });

    expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledOnce();
  });

  it("WAITLIST_EXPIRY: legacy payload with no venueId still reaches handleExpiry, and logs a warning (ADR-026 §3.3 item 7)", async () => {
    const deps = makeDeps();
    const scheduler = new JobScheduler({ redisUrl: "redis://localhost:6379" });
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    // A job enqueued before this fix shipped carries only { waitlistEntryId }
    // — BullMQ never re-serializes an already-queued payload, so this shape
    // stays reachable in production even after every caller enqueues
    // venueId. The handler must fall back to its pre-fix behavior (no
    // runWithVenueContext wrap) for it, rather than inventing a cross-venue
    // lookup, and must say so via a warning naming the job and entry id.
    await scheduler.schedule(
      JOB_TYPES.WAITLIST_EXPIRY,
      { waitlistEntryId: "entry_1" },
      1000,
      `${JOB_TYPES.WAITLIST_EXPIRY}:entry_1`
    );
    expect(bus.scheduled).toContainEqual(
      expect.objectContaining({ type: JOB_TYPES.WAITLIST_EXPIRY })
    );

    await bus.processor!({ name: JOB_TYPES.WAITLIST_EXPIRY, data: { waitlistEntryId: "entry_1" } });

    expect(deps.handleWaitlistExpiry).toHaveBeenCalledWith({ waitlistEntryId: "entry_1" });
    expect(deps.dispatcher.sendBookingReminder).not.toHaveBeenCalled();
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: JOB_TYPES.WAITLIST_EXPIRY,
        waitlistEntryId: "entry_1",
      }),
      expect.stringContaining("no venueId")
    );
  });

  it("WAITLIST_EXPIRY runs the handler body inside runWithVenueContext carrying payload.venueId when present (ADR-026 §3.3 item 7)", async () => {
    const observedVenueIds: Array<string | null> = [];
    const deps = makeDeps();
    deps.handleWaitlistExpiry.mockImplementation(async () => {
      observedVenueIds.push(getCurrentVenueId());
    });
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    const payload: WaitlistExpiryPayload = { waitlistEntryId: "entry_1", venueId: "venue_9" };
    await bus.processor!({ name: JOB_TYPES.WAITLIST_EXPIRY, data: payload });

    // The handler body — the call into handleWaitlistExpiry — must observe
    // the payload's venueId as the current RLS-scoping venue context.
    expect(observedVenueIds).toEqual(["venue_9"]);
    expect(deps.handleWaitlistExpiry).toHaveBeenCalledWith({ waitlistEntryId: "entry_1" });
    expect(deps.logger.warn).not.toHaveBeenCalled();
    // The context must not leak past the handler's own execution.
    expect(getCurrentVenueId()).toBeNull();
  });

  it("BOOKING_REMINDER runs the handler body inside runWithVenueContext carrying payload.venueId (ADR-026 §3.3 item 7)", async () => {
    const observedVenueIds: Array<string | null> = [];
    const deps = makeDeps();
    deps.getReservation.mockImplementation(async (id: string) => {
      observedVenueIds.push(getCurrentVenueId());
      return makeReservation({ id });
    });
    deps.getVenue.mockImplementation(async (id: string) => {
      observedVenueIds.push(getCurrentVenueId());
      return { ...makeVenue(), id };
    });
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    // No request/job is in flight yet — no venue context resolved.
    expect(getCurrentVenueId()).toBeNull();

    await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

    // Both finder calls inside the handler body must observe the payload's
    // venueId as the current RLS-scoping venue context — a call-count
    // assertion alone would not prove the body ran inside the context.
    expect(observedVenueIds).toEqual([reminderPayload.venueId, reminderPayload.venueId]);
    // The context must not leak past the handler's own execution.
    expect(getCurrentVenueId()).toBeNull();
  });

  it("DAY_OF_REMINDER runs the handler body inside runWithVenueContext carrying payload.venueId (ADR-026 §3.3 item 7)", async () => {
    const observedVenueIds: Array<string | null> = [];
    const deps = makeDeps();
    deps.getReservation.mockImplementation(async (id: string) => {
      observedVenueIds.push(getCurrentVenueId());
      return makeReservation({ id });
    });
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await bus.processor!({ name: JOB_TYPES.DAY_OF_REMINDER, data: reminderPayload });

    expect(observedVenueIds).toEqual([reminderPayload.venueId]);
  });

  it("delivers correctly for an in-flight job enqueued by pre-trim code (extra guestEmail/guestPhone/channel fields ignored)", async () => {
    const deps = makeDeps();
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    // Simulates a job that was already sitting in Redis, enqueued by the OLD
    // scheduler code before this deploy — it still carries the removed
    // guestEmail/guestPhone/channel fields. dispatchJob has no payload schema
    // validation (it forwards job.data as `unknown`), and deliverReminder only
    // destructures reservationId/venueId off the payload, so the extra fields
    // are simply ignored rather than rejected.
    const legacyPayload = {
      reservationId: "res_1",
      guestPhone: "+15551230000",
      guestEmail: "jane@example.com",
      venueId: "venue_1",
      channel: "both",
    };

    await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: legacyPayload });

    expect(deps.getReservation).toHaveBeenCalledWith("res_1");
    expect(deps.getVenue).toHaveBeenCalledWith("venue_1");
    expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledOnce();
  });

  it("partial delivery: first attempt rethrows and records email as delivered; the retry skips email", async () => {
    const deps = makeDeps();
    deps.dispatcher.sendBookingReminder
      .mockRejectedValueOnce(new PartialDeliveryError(["email"], [new Error("twilio down")]))
      .mockResolvedValueOnce(undefined);
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    // Minimal stand-in for a BullMQ job: updateData replaces job.data.
    const job = {
      name: JOB_TYPES.BOOKING_REMINDER,
      data: { ...reminderPayload } as Record<string, unknown>,
      updateData: vi.fn(async (d: Record<string, unknown>) => {
        job.data = d;
      }),
    };

    await expect(bus.processor!(job)).rejects.toBeInstanceOf(PartialDeliveryError);
    expect(job.data).toMatchObject({ deliveredChannels: ["email"] });

    await bus.processor!(job);

    expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledTimes(2);
    expect(deps.dispatcher.sendBookingReminder.mock.calls[1]![2]).toEqual({
      skipChannels: ["email"],
    });
  });

  it("reminder with an invalid recipient fails permanently (UnrecoverableError), so BullMQ does not retry", async () => {
    const deps = makeDeps();
    deps.dispatcher.sendBookingReminder.mockRejectedValue(
      new InvalidRecipientError("Resend send failed (validation_error): Invalid `to` field.")
    );
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await expect(
      bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: { ...reminderPayload } })
    ).rejects.toSatisfy(
      (e) => e instanceof UnrecoverableError && e.cause instanceof InvalidRecipientError
    );
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: "res_1", venueId: "venue_1" }),
      expect.any(String)
    );
  });

  it("reminder handler skips delivery when the reservation is gone (no pointless retry)", async () => {
    const deps = makeDeps();
    deps.getReservation.mockResolvedValueOnce(null);
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

    expect(deps.dispatcher.sendBookingReminder).not.toHaveBeenCalled();
  });

  it.each(["CANCELLED", "NO_SHOW", "COMPLETED"] as const)(
    "reminder handler skips delivery for a %s reservation (a closure cancel must not be reminded)",
    async (status) => {
      for (const type of [JOB_TYPES.BOOKING_REMINDER, JOB_TYPES.DAY_OF_REMINDER]) {
        const deps = makeDeps();
        deps.getReservation.mockResolvedValueOnce(makeReservation({ status }));
        new JobWorker({
          redisUrl: "redis://localhost:6379",
          handlers: createReservationJobHandlers(deps),
        });

        await bus.processor!({ name: type, data: reminderPayload });

        expect(deps.dispatcher.sendBookingReminder).not.toHaveBeenCalled();
      }
    }
  );

  it.each(["PENDING", "CONFIRMED"] as const)(
    "reminder handler still delivers for a live %s reservation",
    async (status) => {
      const deps = makeDeps();
      deps.getReservation.mockResolvedValueOnce(makeReservation({ status }));
      new JobWorker({
        redisUrl: "redis://localhost:6379",
        handlers: createReservationJobHandlers(deps),
      });

      await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

      expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledTimes(1);
    }
  );

  it("reminder handler skips delivery when the guest has no email", async () => {
    const deps = makeDeps();
    deps.getReservation.mockResolvedValueOnce(makeReservation({ guestEmail: null }));
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

    expect(deps.dispatcher.sendBookingReminder).not.toHaveBeenCalled();
  });

  it("a reminder carries the venue's saved address (#14718)", async () => {
    const address = {
      line1: "1 Oak St",
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };
    const deps = makeDeps();
    deps.getVenue.mockResolvedValueOnce({
      ...makeVenue(),
      settings: { profile: { address } },
    } as Venue);
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

    expect(deps.dispatcher.sendBookingReminder.mock.calls[0]![0]).toMatchObject({
      venueAddress: "1 Oak St, Portland, OR 97201, US",
    });
  });

  it.each([JOB_TYPES.BOOKING_REMINDER, JOB_TYPES.DAY_OF_REMINDER] as const)(
    "%s: skips delivery when reminderEmailEnabled is false and guest is email-only, transactional-only, or has no guest record (#13791)",
    async (jobType) => {
      for (const guest of [
        { visitCount: 1, communicationPreference: "email_only" },
        { visitCount: 1, communicationPreference: "transactional_only" },
        null,
      ] as const) {
        const deps = makeDeps();
        deps.getVenue.mockResolvedValueOnce({
          ...makeVenue(),
          settings: { reminderEmailEnabled: false },
        } as Venue);
        deps.getReservation.mockResolvedValueOnce(
          makeReservation({ guest: guest as Reservation["guest"] })
        );
        new JobWorker({
          redisUrl: "redis://localhost:6379",
          handlers: createReservationJobHandlers(deps),
        });

        await bus.processor!({ name: jobType, data: reminderPayload });

        expect(deps.dispatcher.sendBookingReminder).not.toHaveBeenCalled();
      }
    }
  );

  it.each([JOB_TYPES.BOOKING_REMINDER, JOB_TYPES.DAY_OF_REMINDER] as const)(
    "%s: skips delivery when reminderEmailEnabled is false and SMS preference has no usable phone (#13791)",
    async (jobType) => {
      for (const preference of ["both", "sms_only"] as const) {
        for (const guestPhone of [null, "  "] as const) {
          const deps = makeDeps();
          deps.getVenue.mockResolvedValueOnce({
            ...makeVenue(),
            settings: { reminderEmailEnabled: false },
          } as Venue);
          deps.getReservation.mockResolvedValueOnce(
            makeReservation({
              guestPhone,
              guest: { visitCount: 1, communicationPreference: preference } as Reservation["guest"],
            })
          );
          new JobWorker({
            redisUrl: "redis://localhost:6379",
            handlers: createReservationJobHandlers(deps),
          });

          await bus.processor!({ name: jobType, data: reminderPayload });

          expect(deps.dispatcher.sendBookingReminder).not.toHaveBeenCalled();
        }
      }
    }
  );

  it.each([JOB_TYPES.BOOKING_REMINDER, JOB_TYPES.DAY_OF_REMINDER] as const)(
    "%s: sends SMS only (skipChannels: ['email']) when reminderEmailEnabled is false and guest has SMS preference and phone (#13791)",
    async (jobType) => {
      for (const preference of ["both", "sms_only"] as const) {
        const deps = makeDeps();
        deps.getVenue.mockResolvedValueOnce({
          ...makeVenue(),
          settings: { reminderEmailEnabled: false },
        } as Venue);
        deps.getReservation.mockResolvedValueOnce(
          makeReservation({
            guestPhone: "+15551230000",
            guest: { visitCount: 1, communicationPreference: preference } as Reservation["guest"],
          })
        );
        new JobWorker({
          redisUrl: "redis://localhost:6379",
          handlers: createReservationJobHandlers(deps),
        });

        await bus.processor!({ name: jobType, data: reminderPayload });

        expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledOnce();
        expect(deps.dispatcher.sendBookingReminder.mock.calls[0]![1]).toBe(preference);
        expect(deps.dispatcher.sendBookingReminder.mock.calls[0]![2]).toEqual({
          skipChannels: ["email"],
        });
      }
    }
  );

  it("deduplicates skipChannels when reminderEmailEnabled is false and deliveredChannels already contains email (#13791)", async () => {
    const deps = makeDeps();
    deps.getVenue.mockResolvedValueOnce({
      ...makeVenue(),
      settings: { reminderEmailEnabled: false },
    } as Venue);
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await bus.processor!({
      name: JOB_TYPES.BOOKING_REMINDER,
      data: { ...reminderPayload, deliveredChannels: ["email"] },
    });

    expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledOnce();
    expect(deps.dispatcher.sendBookingReminder.mock.calls[0]![2]).toEqual({
      skipChannels: ["email"],
    });
  });

  it.each([
    ["true", { reminderEmailEnabled: true }],
    ["undefined", {}],
    ["null", { reminderEmailEnabled: null }],
    ["settings is null", null],
  ])(
    "delivers reminder normally when reminderEmailEnabled is %s (#13791)",
    async (_label, settings) => {
      const deps = makeDeps();
      deps.getVenue.mockResolvedValueOnce({ ...makeVenue(), settings } as Venue);
      new JobWorker({
        redisUrl: "redis://localhost:6379",
        handlers: createReservationJobHandlers(deps),
      });

      await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

      expect(deps.dispatcher.sendBookingReminder).toHaveBeenCalledOnce();
      expect(deps.dispatcher.sendBookingReminder.mock.calls[0]![2]).toEqual({
        skipChannels: [],
      });
    }
  );

  it("defaults preference to email_only when the guest record has no preference", async () => {
    const deps = makeDeps();
    deps.getReservation.mockResolvedValueOnce(makeReservation({ guest: null }));
    new JobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });

    await bus.processor!({ name: JOB_TYPES.BOOKING_REMINDER, data: reminderPayload });

    const reminderCall = deps.dispatcher.sendBookingReminder.mock.calls[0];
    if (!reminderCall) throw new Error("expected a sendBookingReminder call");
    const [, preference] = reminderCall;
    expect(preference).toBe("email_only");
  });

  it("throws UnknownJobTypeError for an unhandled job type so a mis-enqueued job fails loudly (never vanishes)", async () => {
    const deps = makeDeps();
    const handlers = createReservationJobHandlers(deps);

    // POST_VISIT_FOLLOWUP is a known JobType but this service registers no
    // handler for it — dispatchJob must reject, not silently no-op, so
    // BullMQ retries then marks the job failed instead of it vanishing.
    await expect(
      dispatchJob(handlers, { name: JOB_TYPES.POST_VISIT_FOLLOWUP, data: {} })
    ).rejects.toThrow(UnknownJobTypeError);
  });
});

describe("CLOSURE_REFUND handler", () => {
  const payload = { outcomeId: "out_1", venueId: "venue_1" };

  it("runs the refund inside the venue's RLS context with the attempt's finality", async () => {
    let seenVenue: string | null = null;
    const runClosureRefund = vi.fn(async () => {
      seenVenue = getCurrentVenueId();
    });
    const handlers = createReservationJobHandlers({ ...makeDeps(), runClosureRefund });

    await dispatchJob(handlers, {
      name: JOB_TYPES.CLOSURE_REFUND,
      data: payload,
      attemptsMade: 2,
      opts: { attempts: 3 },
    });

    expect(runClosureRefund).toHaveBeenCalledWith(payload, { isFinalAttempt: true });
    expect(seenVenue).toBe("venue_1");
  });

  it("is not final on an earlier attempt", async () => {
    const runClosureRefund = vi.fn().mockResolvedValue(undefined);
    const handlers = createReservationJobHandlers({ ...makeDeps(), runClosureRefund });

    await dispatchJob(handlers, {
      name: JOB_TYPES.CLOSURE_REFUND,
      data: payload,
      attemptsMade: 0,
      opts: { attempts: 3 },
    });

    expect(runClosureRefund).toHaveBeenCalledWith(payload, { isFinalAttempt: false });
  });

  it("turns a permanent refund failure into an UnrecoverableError so it is never retried", async () => {
    const runClosureRefund = vi
      .fn()
      .mockRejectedValue(new ClosureRefundPermanentError("cannot transition"));
    const handlers = createReservationJobHandlers({ ...makeDeps(), runClosureRefund });

    await expect(
      dispatchJob(handlers, { name: JOB_TYPES.CLOSURE_REFUND, data: payload })
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("lets a retryable failure through as is", async () => {
    const boom = new Error("stripe down");
    const handlers = createReservationJobHandlers({
      ...makeDeps(),
      runClosureRefund: vi.fn().mockRejectedValue(boom),
    });

    await expect(
      dispatchJob(handlers, { name: JOB_TYPES.CLOSURE_REFUND, data: payload })
    ).rejects.toBe(boom);
  });
});

describe("createReservationJobWorker lifecycle", () => {
  it("defers worker construction until start(), then close()s on stop()", async () => {
    const deps = makeDeps();
    const runtime = createReservationJobWorker({
      redisUrl: "redis://localhost:6379",
      handlers: createReservationJobHandlers(deps),
    });
    const log = { info: vi.fn(), error: vi.fn() } as unknown as FastifyBaseLogger;

    // Construction is side-effect-free — no worker until start().
    expect(bus.processor).toBeNull();

    runtime.start(log);
    expect(bus.processor).not.toBeNull();
    expect(log.info).toHaveBeenCalled();

    // start() is idempotent — a second call does not build a second worker.
    const processorAfterFirstStart = bus.processor;
    runtime.start(log);
    expect(bus.processor).toBe(processorAfterFirstStart);

    await runtime.stop();
    expect(bus.workerClosed).toBe(true);
  });
});

describe("HOLD_EXPIRY handler (#14291)", () => {
  it("checks the hold inside its venue's context", async () => {
    let venueId: string | null = null;
    const handleHoldExpiry = vi.fn().mockImplementation(async () => {
      venueId = getCurrentVenueId();
    });
    const handlers = createReservationJobHandlers({ ...makeDeps(), handleHoldExpiry });

    await dispatchJob(handlers, {
      name: JOB_TYPES.HOLD_EXPIRY,
      data: { holdId: "hold-1", venueId: "venue_42" },
    });

    expect(venueId).toBe("venue_42");
    expect(handleHoldExpiry).toHaveBeenCalledWith({ holdId: "hold-1", venueId: "venue_42" });
  });
});

describe("EVENT_HOLD_EXPIRY handler (#14341)", () => {
  it("releases the event's tables inside its venue's context", async () => {
    let venueId: string | null = null;
    const handleEventHoldExpiry = vi.fn().mockImplementation(async () => {
      venueId = getCurrentVenueId();
    });
    const handlers = createReservationJobHandlers({ ...makeDeps(), handleEventHoldExpiry });

    await dispatchJob(handlers, {
      name: JOB_TYPES.EVENT_HOLD_EXPIRY,
      data: { eventId: "evt_1", venueId: "venue_42" },
    });

    expect(venueId).toBe("venue_42");
    expect(handleEventHoldExpiry).toHaveBeenCalledWith({ eventId: "evt_1", venueId: "venue_42" });
  });

  it("completes a departed party's booking inside its venue's context", async () => {
    let venueId: string | null = null;
    const completeDepartedParty = vi.fn().mockImplementation(async () => {
      venueId = getCurrentVenueId();
    });
    const handlers = createReservationJobHandlers({ ...makeDeps(), completeDepartedParty });
    const data = {
      tableId: "t1",
      reservationId: "res-1",
      venueId: "venue_42",
      clearedAt: "2026-03-01T20:00:00.000Z",
      actor: { type: "staff", id: "user-1" },
    };

    await dispatchJob(handlers, { name: JOB_TYPES.DEPARTED_PARTY, data });

    expect(venueId).toBe("venue_42");
    expect(completeDepartedParty).toHaveBeenCalledWith(data);
  });
});

describe("SLOT_ALERT_EXPIRY handler (#12877)", () => {
  it("runs handleSlotAlertExpiry inside runWithVenueContext carrying payload.venueId", async () => {
    const observedVenueIds: Array<string | null> = [];
    const handleSlotAlertExpiry = vi.fn().mockImplementation(async () => {
      observedVenueIds.push(getCurrentVenueId());
    });
    const handlers = createReservationJobHandlers({ ...makeDeps(), handleSlotAlertExpiry });

    await dispatchJob(handlers, {
      name: JOB_TYPES.SLOT_ALERT_EXPIRY,
      data: { alertId: "alert_1", venueId: "venue_42" },
    });

    expect(observedVenueIds).toEqual(["venue_42"]);
    expect(handleSlotAlertExpiry).toHaveBeenCalledWith({
      alertId: "alert_1",
      venueId: "venue_42",
    });
    expect(getCurrentVenueId()).toBeNull();
  });
});

describe("PostgresJobWorker fallback — all 7 lifecycle handlers (#13681)", () => {
  function createFakePostgresDb(initial: ScheduledJobRow[]) {
    const rows = initial.map((r) => ({ ...r }));
    const prisma = {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
    };
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      $executeRawUnsafe: vi.fn().mockResolvedValue(0),
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        if (sql.includes("app_claim_scheduled_jobs")) {
          const [workerId, batchSize] = values as [string, number, number, Date];
          const claimed: ScheduledJobRow[] = [];
          for (const row of rows) {
            if (claimed.length >= batchSize) break;
            if (row.status === "PENDING") {
              row.status = "PROCESSING";
              row.lockedBy = workerId;
              row.lockedAt = new Date();
              row.attempts += 1;
              claimed.push({ ...row });
            }
          }
          return claimed;
        }
        return [];
      }),
      scheduledJob: {
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string; status?: string; lockedBy?: string };
            data: Partial<ScheduledJobRow>;
          }) => {
            let count = 0;
            for (const row of rows) {
              if (
                row.id === where.id &&
                (!where.status || row.status === where.status) &&
                (!where.lockedBy || row.lockedBy === where.lockedBy)
              ) {
                Object.assign(row, data);
                count += 1;
              }
            }
            return { count };
          }
        ),
      },
    };
    return { prisma: prisma as unknown as PrismaClient, rows, tx };
  }

  function makeJobRow(
    id: string,
    jobType: string,
    payload: unknown,
    venueId = "venue_1"
  ): ScheduledJobRow {
    const now = new Date("2026-12-25T00:00:00.000Z");
    return {
      id,
      venueId,
      jobType,
      jobKey: `${jobType}:${id}`,
      payload,
      runAt: now,
      lockedAt: null,
      lockedBy: null,
      attempts: 0,
      maxAttempts: 3,
      status: "PENDING",
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  function makeClosureNoticeDeps(): ClosureNoticeDeps {
    const outcome: NoticeOutcome = {
      outcomeId: "out_notice_1",
      venueId: "venue_1",
      reservationId: "res_1",
      action: "cancel",
      deliveries: {},
      rebooked: false,
      closureDate: "2026-12-26",
      message: "Closed for repairs",
      startTime: new Date("2026-12-26T19:00:00.000Z"),
      status: "CONFIRMED",
      endTime: new Date("2026-12-24T21:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:00:00.000Z"),
      venueAddress: null,
      partySize: 2,
      guestName: "Jane",
      guestEmail: "jane@example.com",
      guestPhone: null,
      preference: "email_only",
      refund: null,
      venueName: "The Oak Table",
      timezone: "America/Los_Angeles",
      originHost: null,
      locale: "en-US",
      experience: false,
    };
    return {
      load: vi.fn().mockResolvedValue(outcome),
      offers: vi.fn().mockResolvedValue([]),
      manageUrl: vi.fn().mockReturnValue("https://example.com/manage/tok"),
      record: vi.fn().mockResolvedValue(undefined),
      sendEmail: vi.fn().mockResolvedValue(undefined),
      sendSms: vi.fn().mockResolvedValue(undefined),
      smsEnabled: false,
      logger: { warn: vi.fn() },
    };
  }

  it("registers and dispatches all 7 lifecycle handlers through PostgresJobWorker inside venue context", async () => {
    const observedVenueIds: Array<{ jobType: string; venueId: string | null }> = [];
    const baseDeps = makeDeps();
    baseDeps.getReservation.mockImplementation(async (id: string) => {
      observedVenueIds.push({ jobType: "reminder_lookup", venueId: getCurrentVenueId() });
      return makeReservation({ id });
    });
    baseDeps.handleWaitlistExpiry.mockImplementation(async () => {
      observedVenueIds.push({ jobType: JOB_TYPES.WAITLIST_EXPIRY, venueId: getCurrentVenueId() });
    });
    const handleTimeWaitlistExpiry = vi.fn().mockImplementation(async () => {
      observedVenueIds.push({
        jobType: JOB_TYPES.TIME_WAITLIST_EXPIRY,
        venueId: getCurrentVenueId(),
      });
    });
    const handleSlotAlertExpiry = vi.fn().mockImplementation(async () => {
      observedVenueIds.push({
        jobType: JOB_TYPES.SLOT_ALERT_EXPIRY,
        venueId: getCurrentVenueId(),
      });
    });
    const closureNotice = makeClosureNoticeDeps();
    vi.mocked(closureNotice.load).mockImplementationOnce(async () => {
      observedVenueIds.push({ jobType: JOB_TYPES.CLOSURE_NOTICE, venueId: getCurrentVenueId() });
      return {
        outcomeId: "out_notice_1",
        venueId: "venue_1",
        reservationId: "res_1",
        action: "cancel",
        deliveries: {},
        rebooked: false,
        closureDate: "2026-12-26",
        message: "Closed for repairs",
        startTime: new Date("2026-12-26T19:00:00.000Z"),
        status: "CONFIRMED",
        endTime: new Date("2026-12-24T21:00:00.000Z"),
        updatedAt: new Date("2026-12-20T10:00:00.000Z"),
        venueAddress: null,
        partySize: 2,
        guestName: "Jane",
        guestEmail: "jane@example.com",
        guestPhone: null,
        preference: "email_only",
        refund: null,
        venueName: "The Oak Table",
        timezone: "America/Los_Angeles",
        originHost: null,
        locale: "en-US",
        experience: false,
      };
    });
    const runClosureRefund = vi.fn().mockImplementation(async () => {
      observedVenueIds.push({ jobType: JOB_TYPES.CLOSURE_REFUND, venueId: getCurrentVenueId() });
    });

    const handlers = createReservationJobHandlers({
      ...baseDeps,
      handleTimeWaitlistExpiry,
      handleSlotAlertExpiry,
      closureNotice,
      runClosureRefund,
    });

    expect(Object.keys(handlers)).toEqual(
      expect.arrayContaining([
        JOB_TYPES.BOOKING_REMINDER,
        JOB_TYPES.DAY_OF_REMINDER,
        JOB_TYPES.WAITLIST_EXPIRY,
        JOB_TYPES.TIME_WAITLIST_EXPIRY,
        JOB_TYPES.SLOT_ALERT_EXPIRY,
        JOB_TYPES.CLOSURE_NOTICE,
        JOB_TYPES.CLOSURE_REFUND,
      ])
    );

    const { prisma, rows } = createFakePostgresDb([
      makeJobRow("j1", JOB_TYPES.BOOKING_REMINDER, {
        reservationId: "res_1",
        venueId: "venue_1",
      }),
      makeJobRow("j2", JOB_TYPES.DAY_OF_REMINDER, {
        reservationId: "res_1",
        venueId: "venue_1",
      }),
      makeJobRow("j3", JOB_TYPES.WAITLIST_EXPIRY, {
        waitlistEntryId: "wl_1",
        venueId: "venue_1",
      }),
      makeJobRow("j4", JOB_TYPES.TIME_WAITLIST_EXPIRY, {
        timeWaitlistEntryId: "twl_1",
        venueId: "venue_1",
      }),
      makeJobRow("j5", JOB_TYPES.SLOT_ALERT_EXPIRY, {
        alertId: "alert_1",
        venueId: "venue_1",
      }),
      makeJobRow("j6", JOB_TYPES.CLOSURE_NOTICE, {
        outcomeId: "out_notice_1",
        venueId: "venue_1",
        variant: "closure",
      }),
      makeJobRow("j7", JOB_TYPES.CLOSURE_REFUND, {
        outcomeId: "out_refund_1",
        venueId: "venue_1",
      }),
    ]);

    const worker = createReservationJobWorker({
      redisUrl: null,
      prisma,
      handlers,
      pollIntervalMs: 60_000,
      workerId: "pg-test-worker",
    });

    // Direct check via PostgresJobWorker.pollOnce as well as lifecycle start/stop.
    const pgWorker = new PostgresJobWorker({
      prisma,
      handlers,
      workerId: "pg-test-worker",
      batchSize: 10,
    });
    const summary = await pgWorker.pollOnce();

    expect(summary).toEqual({ claimed: 7, completed: 7, retried: 0, failed: 0 });
    expect(rows.every((r) => r.status === "COMPLETED")).toBe(true);
    expect(baseDeps.dispatcher.sendBookingReminder).toHaveBeenCalledTimes(2);
    expect(baseDeps.handleWaitlistExpiry).toHaveBeenCalledWith({ waitlistEntryId: "wl_1" });
    expect(handleTimeWaitlistExpiry).toHaveBeenCalledWith({
      timeWaitlistEntryId: "twl_1",
      venueId: "venue_1",
    });
    expect(handleSlotAlertExpiry).toHaveBeenCalledWith({
      alertId: "alert_1",
      venueId: "venue_1",
    });
    expect(closureNotice.sendEmail).toHaveBeenCalledOnce();
    expect(closureNotice.record).toHaveBeenCalledOnce();
    expect(runClosureRefund).toHaveBeenCalledWith(
      { outcomeId: "out_refund_1", venueId: "venue_1" },
      { isFinalAttempt: false }
    );
    expect(observedVenueIds.every((entry) => entry.venueId === "venue_1")).toBe(true);
    expect(getCurrentVenueId()).toBeNull();

    // BullMQ worker constructor must not have been used for the Postgres runtime.
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as FastifyBaseLogger;
    worker.start(log);
    expect(bus.processor).toBeNull();
    await worker.stop();
  });

  it("stops an idle or active Postgres poll cycle cleanly without leaking timers", async () => {
    vi.useFakeTimers();
    try {
      let resolveClaim!: (rows: ScheduledJobRow[]) => void;
      const claimPromise = new Promise<ScheduledJobRow[]>((resolve) => {
        resolveClaim = resolve;
      });
      const prisma = {
        $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            $executeRaw: vi.fn().mockResolvedValue(0),
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn(() => claimPromise),
          }),
      } as unknown as PrismaClient;

      const runtime = createReservationJobWorker({
        redisUrl: null,
        prisma,
        handlers: createReservationJobHandlers(makeDeps()),
        pollIntervalMs: 5_000,
      });
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as FastifyBaseLogger;

      runtime.start(log);
      // Trigger the immediate scheduled poll tick so a claim is actively in flight.
      await vi.advanceTimersByTimeAsync(0);

      let stopped = false;
      const stopPromise = runtime.stop().then(() => {
        stopped = true;
      });
      await Promise.resolve();
      expect(stopped).toBe(false);

      // Finish the in-flight poll tick; stop() must resolve and leave zero pending timers.
      resolveClaim([]);
      await stopPromise;
      expect(stopped).toBe(true);
      expect(vi.getTimerCount()).toBe(0);

      // Calling stop() again is a safe no-op.
      await runtime.stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("POST_VISIT_FEEDBACK handler (#13682)", () => {
  const payload = { reservationId: "res_1", venueId: "venue_42" };

  function makeFeedbackDeps(
    overrides: {
      reservation?: Reservation | null;
      venue?: Venue | null;
    } = {}
  ) {
    const postVisitNotifier = {
      sendPostVisitEmail: vi.fn().mockResolvedValue(undefined),
    };
    const deps = makeDeps();
    const observedVenueIds: Array<string | null> = [];
    deps.getReservation.mockImplementation(async () => {
      observedVenueIds.push(getCurrentVenueId());
      return overrides.reservation !== undefined
        ? overrides.reservation
        : makeReservation({
            id: "res_1",
            venueId: "venue_42",
            status: "COMPLETED",
            date: "2026-12-25",
            startTime: "2026-12-25T03:30:00.000Z",
            guestName: "Jane Doe",
            guestEmail: "jane@example.com",
            guestId: "guest_1",
            locale: "fr-CA",
            guest: {
              visitCount: 2,
              unsubscribed: false,
              communicationPreference: "email_only",
            } as Reservation["guest"],
          });
    });
    deps.getVenue.mockImplementation(async () => {
      observedVenueIds.push(getCurrentVenueId());
      return overrides.venue !== undefined
        ? overrides.venue
        : ({
            id: "venue_42",
            name: "The Oak Table",
            slug: "the-oak-table",
            ianaTimezone: "America/Los_Angeles",
            settings: {
              postVisitEmailEnabled: true,
              feedbackUrl: "https://example.com/feedback",
            },
          } as unknown as Venue);
    });
    return { deps, postVisitNotifier, observedVenueIds };
  }

  it("sends post-visit email inside venue context with visitDate formatted in venue ianaTimezone", async () => {
    const { deps, postVisitNotifier, observedVenueIds } = makeFeedbackDeps();
    const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

    await dispatchJob(handlers, {
      name: JOB_TYPES.POST_VISIT_FEEDBACK,
      data: payload,
    });

    expect(observedVenueIds).toEqual(["venue_42", "venue_42"]);
    expect(getCurrentVenueId()).toBeNull();
    // 2026-12-25T03:30:00.000Z is 2026-12-24 19:30 PST in America/Los_Angeles.
    expect(postVisitNotifier.sendPostVisitEmail).toHaveBeenCalledWith({
      reservationId: "res_1",
      guestId: "guest_1",
      guestEmail: "jane@example.com",
      guestFirstName: "Jane",
      unsubscribed: false,
      communicationPreference: "email_only",
      venueName: "The Oak Table",
      venueSlug: "the-oak-table",
      originHost: null,
      locale: "fr-CA",
      venuePostVisitEmailEnabled: true,
      visitDate: "2026-12-24",
      feedbackUrl: "https://example.com/feedback",
    });
  });

  it.each(["PENDING", "CONFIRMED", "CANCELLED", "NO_SHOW"] as const)(
    "skips cleanly when reservation status is %s (no longer COMPLETED)",
    async (status) => {
      const { deps, postVisitNotifier } = makeFeedbackDeps({
        reservation: makeReservation({ status, venueId: "venue_42" }),
      });
      const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

      await dispatchJob(handlers, {
        name: JOB_TYPES.POST_VISIT_FEEDBACK,
        data: payload,
      });

      expect(postVisitNotifier.sendPostVisitEmail).not.toHaveBeenCalled();
      expect(deps.getVenue).not.toHaveBeenCalled();
    }
  );

  it("skips cleanly when reservation is missing", async () => {
    const { deps, postVisitNotifier } = makeFeedbackDeps({ reservation: null });
    const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

    await dispatchJob(handlers, {
      name: JOB_TYPES.POST_VISIT_FEEDBACK,
      data: payload,
    });

    expect(postVisitNotifier.sendPostVisitEmail).not.toHaveBeenCalled();
  });

  it.each([null, "", "   "])(
    "skips cleanly for walk-in / missing guestEmail (%j)",
    async (guestEmail) => {
      const { deps, postVisitNotifier } = makeFeedbackDeps({
        reservation: makeReservation({
          status: "COMPLETED",
          venueId: "venue_42",
          guestEmail,
        }),
      });
      const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

      await dispatchJob(handlers, {
        name: JOB_TYPES.POST_VISIT_FEEDBACK,
        data: payload,
      });

      expect(postVisitNotifier.sendPostVisitEmail).not.toHaveBeenCalled();
      expect(deps.getVenue).not.toHaveBeenCalled();
    }
  );

  it("skips cleanly when venuePostVisitEmailEnabled is false", async () => {
    const { deps, postVisitNotifier } = makeFeedbackDeps({
      venue: {
        id: "venue_42",
        name: "The Oak Table",
        ianaTimezone: "America/Los_Angeles",
        settings: { postVisitEmailEnabled: false },
      } as unknown as Venue,
    });
    const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

    await dispatchJob(handlers, {
      name: JOB_TYPES.POST_VISIT_FEEDBACK,
      data: payload,
    });

    expect(postVisitNotifier.sendPostVisitEmail).not.toHaveBeenCalled();
  });

  it("skips cleanly when guest is unsubscribed", async () => {
    const { deps, postVisitNotifier } = makeFeedbackDeps({
      reservation: makeReservation({
        status: "COMPLETED",
        venueId: "venue_42",
        guest: {
          visitCount: 2,
          unsubscribed: true,
          communicationPreference: "email_only",
        } as Reservation["guest"],
      }),
    });
    const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

    await dispatchJob(handlers, {
      name: JOB_TYPES.POST_VISIT_FEEDBACK,
      data: payload,
    });

    expect(postVisitNotifier.sendPostVisitEmail).not.toHaveBeenCalled();
  });

  it("skips cleanly when guest communicationPreference is transactional_only", async () => {
    const { deps, postVisitNotifier } = makeFeedbackDeps({
      reservation: makeReservation({
        status: "COMPLETED",
        venueId: "venue_42",
        guest: {
          visitCount: 2,
          unsubscribed: false,
          communicationPreference: "transactional_only",
        } as Reservation["guest"],
      }),
    });
    const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

    await dispatchJob(handlers, {
      name: JOB_TYPES.POST_VISIT_FEEDBACK,
      data: payload,
    });

    expect(postVisitNotifier.sendPostVisitEmail).not.toHaveBeenCalled();
  });

  it("passes null feedbackUrl when venue settings omit or blank feedbackUrl", async () => {
    const { deps, postVisitNotifier } = makeFeedbackDeps({
      venue: {
        id: "venue_42",
        name: "The Oak Table",
        slug: "the-oak-table",
        ianaTimezone: "Asia/Tokyo",
        settings: { postVisitEmailEnabled: true, feedbackUrl: "   " },
      } as unknown as Venue,
    });
    deps.getReservation.mockResolvedValueOnce(
      makeReservation({
        id: "res_1",
        venueId: "venue_42",
        status: "COMPLETED",
        date: "2026-12-24",
        startTime: "2026-12-24T16:30:00.000Z",
      })
    );
    const handlers = createReservationJobHandlers({ ...deps, postVisitNotifier });

    await dispatchJob(handlers, {
      name: JOB_TYPES.POST_VISIT_FEEDBACK,
      data: payload,
    });

    // 2026-12-24T16:30:00.000Z is 2026-12-25 01:30 JST in Asia/Tokyo.
    expect(postVisitNotifier.sendPostVisitEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        visitDate: "2026-12-25",
        feedbackUrl: null,
      })
    );
  });
});
