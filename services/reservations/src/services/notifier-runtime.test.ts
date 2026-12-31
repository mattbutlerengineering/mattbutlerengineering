import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type * as Jobs from "../jobs/index.js";

// ─── Mocks ──────────────────────────────────────────────────────────────────
// Replace both the BullMQ JobScheduler and PostgresJobScheduler with fakes so
// neither Redis nor Postgres is touched. Constructor spies prove construction
// is deferred until first use and that the right backend is selected.

const bullScheduleSpy = vi.fn().mockResolvedValue("bull-job-1");
const bullCancelSpy = vi.fn().mockResolvedValue(true);
const bullReplaceIfPresentSpy = vi.fn().mockResolvedValue(true);
const bullRequeueSpy = vi.fn().mockResolvedValue("added");
const jobSchedulerCtor = vi.fn();

const pgScheduleSpy = vi.fn().mockResolvedValue("pg-job-1");
const pgCancelSpy = vi.fn().mockResolvedValue(true);
const pgReplaceIfPresentSpy = vi.fn().mockResolvedValue(true);
const pgRequeueSpy = vi.fn().mockResolvedValue("added");
const postgresJobSchedulerCtor = vi.fn();

vi.mock("../jobs/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Jobs>();
  class FakeJobScheduler {
    schedule = bullScheduleSpy;
    cancel = bullCancelSpy;
    replaceIfPresent = bullReplaceIfPresentSpy;
    requeue = bullRequeueSpy;
    constructor(config: { redisUrl: string }) {
      jobSchedulerCtor(config);
    }
  }
  return { ...actual, JobScheduler: FakeJobScheduler };
});

vi.mock("./postgres-job-scheduler.js", () => {
  class FakePostgresJobScheduler {
    schedule = pgScheduleSpy;
    cancel = pgCancelSpy;
    replaceIfPresent = pgReplaceIfPresentSpy;
    requeue = pgRequeueSpy;
    constructor(config: { prisma: unknown }) {
      postgresJobSchedulerCtor(config);
    }
  }
  return { PostgresJobScheduler: FakePostgresJobScheduler };
});

const fakePrisma = { __mockPrisma: true };
vi.mock("./database.js", () => ({
  prisma: fakePrisma,
}));

import { createNotifierRuntime } from "./notifier-runtime.js";
import { JOB_TYPES } from "../jobs/index.js";
import type { ReminderPayload } from "../jobs/index.js";

const ORIGINAL_ENV = process.env;

beforeEach(() => {
  vi.clearAllMocks();
  process.env = { ...ORIGINAL_ENV };
  delete process.env.REDIS_URL;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_FROM_NUMBER;
});

afterEach(() => {
  process.env = ORIGINAL_ENV;
});

describe("createNotifierRuntime", () => {
  it("is side-effect-free: constructing the runtime opens neither Redis nor Postgres scheduler", () => {
    const runtime = createNotifierRuntime();
    expect(jobSchedulerCtor).not.toHaveBeenCalled();
    expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
    // Merely holding a reference to the scheduler is not a use.
    expect(runtime.scheduler).toBeDefined();
    expect(jobSchedulerCtor).not.toHaveBeenCalled();
    expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
  });

  it("smsAdapter is null when Twilio env vars are absent", () => {
    const runtime = createNotifierRuntime();
    expect(runtime.smsAdapter).toBeNull();
  });

  describe("when REDIS_URL is configured (BullMQ path unchanged)", () => {
    beforeEach(() => {
      process.env.REDIS_URL = "redis://custom:6380";
    });

    it("lazily constructs exactly one JobScheduler on first use and reuses it", async () => {
      const runtime = createNotifierRuntime();

      await runtime.scheduler.schedule(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: "e1", venueId: "v1" },
        1000,
        "j1"
      );
      await runtime.scheduler.cancel("j1");
      await runtime.scheduler.requeue(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: "e1", venueId: "v1" },
        "j1"
      );

      expect(jobSchedulerCtor).toHaveBeenCalledOnce();
      expect(jobSchedulerCtor).toHaveBeenCalledWith({ redisUrl: "redis://custom:6380" });
      expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
      expect(bullRequeueSpy).toHaveBeenCalledWith(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: "e1", venueId: "v1" },
        "j1"
      );
    });

    it("constructs JobScheduler exactly once under concurrent first calls", async () => {
      const runtime = createNotifierRuntime();

      await Promise.all([
        runtime.scheduler.schedule(
          JOB_TYPES.WAITLIST_EXPIRY,
          { waitlistEntryId: "e1", venueId: "v1" },
          1000,
          "j1"
        ),
        runtime.scheduler.cancel("j1"),
      ]);

      expect(jobSchedulerCtor).toHaveBeenCalledOnce();
      expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
    });

    it("clears the cached scheduler promise on rejection so subsequent calls retry", async () => {
      const runtime = createNotifierRuntime();
      jobSchedulerCtor.mockImplementationOnce(() => {
        throw new Error("transient scheduler init failure");
      });

      await expect(
        runtime.scheduler.schedule(
          JOB_TYPES.WAITLIST_EXPIRY,
          { waitlistEntryId: "e1", venueId: "v1" },
          1000,
          "j1"
        )
      ).rejects.toThrow("transient scheduler init failure");

      await runtime.scheduler.schedule(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: "e1", venueId: "v1" },
        1000,
        "j2"
      );

      expect(jobSchedulerCtor).toHaveBeenCalledTimes(2);
      expect(bullScheduleSpy).toHaveBeenCalledOnce();
    });

    it("forwards schedule() with the exact typed payload, delay and jobId", async () => {
      const runtime = createNotifierRuntime();
      const payload: ReminderPayload = {
        reservationId: "r1",
        venueId: "v1",
      };

      await runtime.scheduler.schedule(
        JOB_TYPES.BOOKING_REMINDER,
        payload,
        5000,
        "booking-reminder:r1"
      );

      expect(bullScheduleSpy).toHaveBeenCalledWith(
        JOB_TYPES.BOOKING_REMINDER,
        payload,
        5000,
        "booking-reminder:r1"
      );
    });

    it("forwards schedule() options", async () => {
      const runtime = createNotifierRuntime();
      await runtime.scheduler.schedule(
        "booking-reminder",
        { reservationId: "r1", venueId: "v1" },
        60_000,
        "booking-reminder_r1",
        { rerun: true }
      );
      expect(bullScheduleSpy.mock.calls.at(-1)?.[4]).toEqual({ rerun: true });
    });

    it("forwards cancel() to the underlying BullMQ scheduler", async () => {
      const runtime = createNotifierRuntime();

      await runtime.scheduler.cancel("booking-reminder:r9");

      expect(bullCancelSpy).toHaveBeenCalledWith("booking-reminder:r9");
    });

    it("reads REDIS_URL unchanged when NODE_ENV=production", async () => {
      process.env.NODE_ENV = "production";
      process.env.REDIS_URL = "redis://prod-host:6379";

      const runtime = createNotifierRuntime();

      expect(runtime.redisUrl).toBe("redis://prod-host:6379");

      await runtime.scheduler.schedule(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: "e1", venueId: "v1" },
        1,
        "j"
      );
      expect(jobSchedulerCtor).toHaveBeenCalledWith({ redisUrl: "redis://prod-host:6379" });
      expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
    });
  });

  describe("Postgres fallback when REDIS_URL is unset (#13681 / #13679)", () => {
    it.each(["production", "development", "test"] as const)(
      "falls back to PostgresJobScheduler without dialing localhost:6379 in NODE_ENV=%s",
      async (env) => {
        process.env.NODE_ENV = env;
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
        try {
          const runtime = createNotifierRuntime();

          expect(runtime.redisUrl).toBeNull();
          expect(errorSpy).not.toHaveBeenCalled();
          if (env === "production") {
            expect(infoSpy).toHaveBeenCalledWith(
              expect.stringContaining("REDIS_URL is not set in production")
            );
          } else {
            expect(infoSpy).not.toHaveBeenCalled();
          }
          expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();

          const payload: ReminderPayload = {
            reservationId: "r1",
            venueId: "v1",
          };
          const scheduledId = await runtime.scheduler.schedule(
            JOB_TYPES.BOOKING_REMINDER,
            payload,
            2500,
            "booking-reminder:r1"
          );
          const cancelled = await runtime.scheduler.cancel("booking-reminder:r1");
          const requeueStatus = await runtime.scheduler.requeue(
            JOB_TYPES.BOOKING_REMINDER,
            payload,
            "booking-reminder:r1"
          );

          expect(scheduledId).toBe("pg-job-1");
          expect(cancelled).toBe(true);
          expect(requeueStatus).toBe("added");
          expect(postgresJobSchedulerCtor).toHaveBeenCalledOnce();
          expect(postgresJobSchedulerCtor).toHaveBeenCalledWith({ prisma: fakePrisma });
          expect(jobSchedulerCtor).not.toHaveBeenCalled();
          expect(pgScheduleSpy).toHaveBeenCalledWith(
            JOB_TYPES.BOOKING_REMINDER,
            payload,
            2500,
            "booking-reminder:r1"
          );
          expect(pgCancelSpy).toHaveBeenCalledWith("booking-reminder:r1");
          expect(pgRequeueSpy).toHaveBeenCalledWith(
            JOB_TYPES.BOOKING_REMINDER,
            payload,
            "booking-reminder:r1"
          );
        } finally {
          errorSpy.mockRestore();
          infoSpy.mockRestore();
        }
      }
    );

    it("treats whitespace-only REDIS_URL as unset and uses PostgresJobScheduler", async () => {
      process.env.NODE_ENV = "production";
      process.env.REDIS_URL = "   ";
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);

      try {
        const runtime = createNotifierRuntime();
        expect(runtime.redisUrl).toBeNull();
        expect(infoSpy).toHaveBeenCalledWith(
          expect.stringContaining("REDIS_URL is not set in production")
        );

        await runtime.scheduler.schedule(
          JOB_TYPES.WAITLIST_EXPIRY,
          { waitlistEntryId: "e1", venueId: "v1" },
          10,
          "j1"
        );

        expect(postgresJobSchedulerCtor).toHaveBeenCalledOnce();
        expect(jobSchedulerCtor).not.toHaveBeenCalled();
      } finally {
        infoSpy.mockRestore();
      }
    });

    it("constructs PostgresJobScheduler once under concurrent calls and retries after init failure", async () => {
      process.env.NODE_ENV = "production";
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
      try {
        const runtime = createNotifierRuntime();

        postgresJobSchedulerCtor.mockImplementationOnce(() => {
          throw new Error("transient pg scheduler init failure");
        });

        await expect(
          runtime.scheduler.schedule(
            JOB_TYPES.WAITLIST_EXPIRY,
            { waitlistEntryId: "e1", venueId: "v1" },
            1000,
            "j1"
          )
        ).rejects.toThrow("transient pg scheduler init failure");

        await Promise.all([
          runtime.scheduler.schedule(
            JOB_TYPES.WAITLIST_EXPIRY,
            { waitlistEntryId: "e1", venueId: "v1" },
            1000,
            "j2"
          ),
          runtime.scheduler.cancel("j2"),
        ]);

        expect(postgresJobSchedulerCtor).toHaveBeenCalledTimes(2);
        expect(pgScheduleSpy).toHaveBeenCalledOnce();
        expect(pgCancelSpy).toHaveBeenCalledWith("j2");
        expect(jobSchedulerCtor).not.toHaveBeenCalled();
      } finally {
        infoSpy.mockRestore();
      }
    });
  });
});
