import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type * as Jobs from "../jobs/index.js";
import type { PrismaClient } from "../generated/prisma/index.js";

// ─── Mocks ──────────────────────────────────────────────────────────────────
// Replace both JobScheduler (BullMQ) and PostgresJobScheduler with fakes so no
// Redis connection or database is opened.

const scheduleSpy = vi.fn().mockResolvedValue("job-1");
const cancelSpy = vi.fn().mockResolvedValue(true);
const requeueSpy = vi.fn().mockResolvedValue("added");
const jobSchedulerCtor = vi.fn();

const pgScheduleSpy = vi.fn().mockResolvedValue("pg-job-1");
const pgCancelSpy = vi.fn().mockResolvedValue(true);
const pgRequeueSpy = vi.fn().mockResolvedValue("added");
const postgresJobSchedulerCtor = vi.fn();

vi.mock("../jobs/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Jobs>();
  class FakeJobScheduler {
    schedule = scheduleSpy;
    cancel = cancelSpy;
    requeue = requeueSpy;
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
    requeue = pgRequeueSpy;
    constructor(config: { prisma: PrismaClient }) {
      postgresJobSchedulerCtor(config);
    }
  }
  return { PostgresJobScheduler: FakePostgresJobScheduler };
});

import { createNotifierRuntime, JobQueueUnavailableError } from "./notifier-runtime.js";
import { JOB_TYPES } from "../jobs/index.js";
import type { ReminderPayload } from "../jobs/index.js";

const ORIGINAL_ENV = process.env;
const fakePrisma = { $transaction: vi.fn() } as unknown as PrismaClient;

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
  describe("BullMQ backend (REDIS_URL configured)", () => {
    beforeEach(() => {
      process.env.REDIS_URL = "redis://custom:6380";
    });

    it("is side-effect-free: constructing the runtime does NOT open the scheduler's Redis connection", () => {
      const runtime = createNotifierRuntime({ prisma: fakePrisma });
      expect(runtime.backend).toBe("bullmq");
      expect(runtime.redisUrl).toBe("redis://custom:6380");
      expect(jobSchedulerCtor).not.toHaveBeenCalled();
      expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
      expect(runtime.scheduler).toBeDefined();
      expect(jobSchedulerCtor).not.toHaveBeenCalled();
    });

    it("lazily constructs exactly one JobScheduler on first use and reuses it", async () => {
      const runtime = createNotifierRuntime({ prisma: fakePrisma });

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
    });

    it("constructs JobScheduler exactly once under concurrent first calls", async () => {
      const runtime = createNotifierRuntime({ prisma: fakePrisma });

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
      const runtime = createNotifierRuntime({ prisma: fakePrisma });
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
      expect(scheduleSpy).toHaveBeenCalledOnce();
    });

    it("forwards schedule(), cancel(), and requeue() with exact typed args", async () => {
      const runtime = createNotifierRuntime({ prisma: fakePrisma });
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
      await runtime.scheduler.cancel("booking-reminder:r9");
      await runtime.scheduler.requeue(JOB_TYPES.BOOKING_REMINDER, payload, "booking-reminder:r1");

      expect(scheduleSpy).toHaveBeenCalledWith(
        JOB_TYPES.BOOKING_REMINDER,
        payload,
        5000,
        "booking-reminder:r1"
      );
      expect(cancelSpy).toHaveBeenCalledWith("booking-reminder:r9");
      expect(requeueSpy).toHaveBeenCalledWith(
        JOB_TYPES.BOOKING_REMINDER,
        payload,
        "booking-reminder:r1"
      );
    });

    it("uses the provided REDIS_URL unchanged when NODE_ENV=production", async () => {
      process.env.NODE_ENV = "production";
      process.env.REDIS_URL = "redis://prod-host:6379";
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

      try {
        const runtime = createNotifierRuntime({ prisma: fakePrisma });

        expect(runtime.backend).toBe("bullmq");
        expect(runtime.redisUrl).toBe("redis://prod-host:6379");
        expect(infoSpy).not.toHaveBeenCalled();
        expect(errorSpy).not.toHaveBeenCalled();

        await runtime.scheduler.schedule(
          JOB_TYPES.WAITLIST_EXPIRY,
          { waitlistEntryId: "e1", venueId: "v1" },
          1,
          "j"
        );
        expect(jobSchedulerCtor).toHaveBeenCalledWith({ redisUrl: "redis://prod-host:6379" });
        expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
      } finally {
        infoSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });
  });

  describe("Postgres fallback backend (REDIS_URL unset, #13681)", () => {
    let infoSpy: ReturnType<typeof vi.spyOn>;
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
      errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(() => {
      infoSpy.mockRestore();
      errorSpy.mockRestore();
    });

    it.each(["production", "development", "test"] as const)(
      "selects postgres backend and never falls back to redis://localhost:6379 when NODE_ENV=%s",
      (nodeEnv) => {
        process.env.NODE_ENV = nodeEnv;

        const runtime = createNotifierRuntime({ prisma: fakePrisma });

        expect(runtime.redisUrl).toBeNull();
        expect(runtime.backend).toBe("postgres");
        expect(jobSchedulerCtor).not.toHaveBeenCalled();
        expect(postgresJobSchedulerCtor).not.toHaveBeenCalled();
      }
    );

    it("treats whitespace-only REDIS_URL as unset and selects postgres", () => {
      process.env.NODE_ENV = "production";
      process.env.REDIS_URL = "   ";

      const runtime = createNotifierRuntime({ prisma: fakePrisma });

      expect(runtime.redisUrl).toBeNull();
      expect(runtime.backend).toBe("postgres");
    });

    it("logs an info-level message (not error) naming REDIS_URL and Postgres in production", () => {
      process.env.NODE_ENV = "production";

      createNotifierRuntime({ prisma: fakePrisma });

      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("REDIS_URL"));
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("Postgres"));
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("never throws JobQueueUnavailableError or constructs BullMQ JobScheduler in production", async () => {
      process.env.NODE_ENV = "production";
      const runtime = createNotifierRuntime({ prisma: fakePrisma });
      const payload: ReminderPayload = { reservationId: "r1", venueId: "v1" };

      await expect(
        runtime.scheduler.schedule(JOB_TYPES.BOOKING_REMINDER, payload, 1000, "j1")
      ).resolves.toBe("pg-job-1");
      await expect(runtime.scheduler.cancel("j1")).resolves.toBe(true);
      await expect(
        runtime.scheduler.requeue(JOB_TYPES.BOOKING_REMINDER, payload, "j1")
      ).resolves.toBe("added");

      expect(jobSchedulerCtor).not.toHaveBeenCalled();
      expect(postgresJobSchedulerCtor).toHaveBeenCalledOnce();
      expect(postgresJobSchedulerCtor).toHaveBeenCalledWith({ prisma: fakePrisma });
      expect(pgScheduleSpy).toHaveBeenCalledWith(JOB_TYPES.BOOKING_REMINDER, payload, 1000, "j1");
      expect(pgCancelSpy).toHaveBeenCalledWith("j1");
      expect(pgRequeueSpy).toHaveBeenCalledWith(JOB_TYPES.BOOKING_REMINDER, payload, "j1");
      expect(JobQueueUnavailableError).toBeDefined();
    });

    it("lazily constructs PostgresJobScheduler once under concurrent first calls", async () => {
      process.env.NODE_ENV = "production";
      const runtime = createNotifierRuntime({ prisma: fakePrisma });

      await Promise.all([
        runtime.scheduler.schedule(
          JOB_TYPES.WAITLIST_EXPIRY,
          { waitlistEntryId: "e1", venueId: "v1" },
          1000,
          "j1"
        ),
        runtime.scheduler.cancel("j1"),
      ]);

      expect(postgresJobSchedulerCtor).toHaveBeenCalledOnce();
      expect(jobSchedulerCtor).not.toHaveBeenCalled();
    });

    it("clears the cached Postgres scheduler promise on init rejection so subsequent calls retry", async () => {
      process.env.NODE_ENV = "production";
      const runtime = createNotifierRuntime({ prisma: fakePrisma });
      postgresJobSchedulerCtor.mockImplementationOnce(() => {
        throw new Error("transient postgres scheduler init failure");
      });

      await expect(
        runtime.scheduler.schedule(
          JOB_TYPES.WAITLIST_EXPIRY,
          { waitlistEntryId: "e1", venueId: "v1" },
          1000,
          "j1"
        )
      ).rejects.toThrow("transient postgres scheduler init failure");

      await runtime.scheduler.schedule(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: "e1", venueId: "v1" },
        1000,
        "j2"
      );

      expect(postgresJobSchedulerCtor).toHaveBeenCalledTimes(2);
      expect(pgScheduleSpy).toHaveBeenCalledOnce();
    });
  });

  it("smsAdapter is null when Twilio env vars are absent", () => {
    const runtime = createNotifierRuntime({ prisma: fakePrisma });
    expect(runtime.smsAdapter).toBeNull();
  });
});
