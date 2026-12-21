import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type * as Jobs from "../jobs/index.js";

// ─── Mocks ──────────────────────────────────────────────────────────────────
// Replace the real JobScheduler with a fake so no Redis connection is opened.
// The ctor spy lets us prove construction is deferred until first use, and the
// schedule/cancel spies let us assert the typed payload survives the seam.

const scheduleSpy = vi.fn().mockResolvedValue("job-1");
const cancelSpy = vi.fn().mockResolvedValue(undefined);
const jobSchedulerCtor = vi.fn();

vi.mock("../jobs/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof Jobs>();
  class FakeJobScheduler {
    schedule = scheduleSpy;
    cancel = cancelSpy;
    constructor(config: { redisUrl: string }) {
      jobSchedulerCtor(config);
    }
  }
  return { ...actual, JobScheduler: FakeJobScheduler };
});

import { createNotifierRuntime, JobQueueUnavailableError } from "./notifier-runtime.js";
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
  it("is side-effect-free: constructing the runtime does NOT open the scheduler's Redis connection", () => {
    const runtime = createNotifierRuntime();
    expect(jobSchedulerCtor).not.toHaveBeenCalled();
    // Merely holding a reference to the scheduler is not a use.
    expect(runtime.scheduler).toBeDefined();
    expect(jobSchedulerCtor).not.toHaveBeenCalled();
  });

  it("lazily constructs exactly one JobScheduler on first use and reuses it", async () => {
    const runtime = createNotifierRuntime();

    await runtime.scheduler.schedule(
      JOB_TYPES.WAITLIST_EXPIRY,
      { waitlistEntryId: "e1" },
      1000,
      "j1"
    );
    await runtime.scheduler.cancel("j1");

    expect(jobSchedulerCtor).toHaveBeenCalledOnce();
  });

  it("constructs JobScheduler exactly once under concurrent first calls", async () => {
    const runtime = createNotifierRuntime();

    await Promise.all([
      runtime.scheduler.schedule(JOB_TYPES.WAITLIST_EXPIRY, { waitlistEntryId: "e1" }, 1000, "j1"),
      runtime.scheduler.cancel("j1"),
    ]);

    expect(jobSchedulerCtor).toHaveBeenCalledOnce();
  });

  it("clears the cached scheduler promise on rejection so subsequent calls retry", async () => {
    const runtime = createNotifierRuntime();
    jobSchedulerCtor.mockImplementationOnce(() => {
      throw new Error("transient scheduler init failure");
    });

    await expect(
      runtime.scheduler.schedule(JOB_TYPES.WAITLIST_EXPIRY, { waitlistEntryId: "e1" }, 1000, "j1")
    ).rejects.toThrow("transient scheduler init failure");

    await runtime.scheduler.schedule(
      JOB_TYPES.WAITLIST_EXPIRY,
      { waitlistEntryId: "e1" },
      1000,
      "j2"
    );

    expect(jobSchedulerCtor).toHaveBeenCalledTimes(2);
    expect(scheduleSpy).toHaveBeenCalledOnce();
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

    expect(scheduleSpy).toHaveBeenCalledWith(
      JOB_TYPES.BOOKING_REMINDER,
      payload,
      5000,
      "booking-reminder:r1"
    );
  });

  it("forwards cancel() to the underlying scheduler", async () => {
    const runtime = createNotifierRuntime();

    await runtime.scheduler.cancel("booking-reminder:r9");

    expect(cancelSpy).toHaveBeenCalledWith("booking-reminder:r9");
  });

  it("reads REDIS_URL from env and passes it to the scheduler", async () => {
    process.env.REDIS_URL = "redis://custom:6380";
    const runtime = createNotifierRuntime();

    expect(runtime.redisUrl).toBe("redis://custom:6380");

    await runtime.scheduler.schedule(JOB_TYPES.WAITLIST_EXPIRY, { waitlistEntryId: "e1" }, 1, "j");
    expect(jobSchedulerCtor).toHaveBeenCalledWith({ redisUrl: "redis://custom:6380" });
  });

  it("defaults REDIS_URL to redis://localhost:6379 when unset", () => {
    const runtime = createNotifierRuntime();
    expect(runtime.redisUrl).toBe("redis://localhost:6379");
  });

  it("smsAdapter is null when Twilio env vars are absent", () => {
    const runtime = createNotifierRuntime();
    expect(runtime.smsAdapter).toBeNull();
  });

  describe("production REDIS_URL guard (#4172)", () => {
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(() => {
      errorSpy.mockRestore();
    });

    it("does NOT fall back to redis://localhost:6379 when NODE_ENV=production and REDIS_URL is unset", () => {
      process.env.NODE_ENV = "production";

      const runtime = createNotifierRuntime();

      expect(runtime.redisUrl).toBeNull();
    });

    it("logs an error-level message naming REDIS_URL when NODE_ENV=production and REDIS_URL is unset", () => {
      process.env.NODE_ENV = "production";

      createNotifierRuntime();

      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("REDIS_URL"));
    });

    it("does NOT open a Redis connection when scheduling in production with REDIS_URL unset", async () => {
      process.env.NODE_ENV = "production";
      const runtime = createNotifierRuntime();

      await expect(
        runtime.scheduler.schedule(JOB_TYPES.WAITLIST_EXPIRY, { waitlistEntryId: "e1" }, 1, "j")
      ).rejects.toThrow(/REDIS_URL/);
      expect(jobSchedulerCtor).not.toHaveBeenCalled();
    });

    it("rejects with a JobQueueUnavailableError callers can degrade on (#8257)", async () => {
      process.env.NODE_ENV = "production";
      const runtime = createNotifierRuntime();

      await expect(
        runtime.scheduler.schedule(JOB_TYPES.WAITLIST_EXPIRY, { waitlistEntryId: "e1" }, 1, "j")
      ).rejects.toBeInstanceOf(JobQueueUnavailableError);
      await expect(runtime.scheduler.cancel("j")).rejects.toBeInstanceOf(JobQueueUnavailableError);
    });

    it("uses the provided REDIS_URL unchanged when NODE_ENV=production and REDIS_URL is set", async () => {
      process.env.NODE_ENV = "production";
      process.env.REDIS_URL = "redis://prod-host:6379";

      const runtime = createNotifierRuntime();

      expect(runtime.redisUrl).toBe("redis://prod-host:6379");
      expect(errorSpy).not.toHaveBeenCalled();

      await runtime.scheduler.schedule(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: "e1" },
        1,
        "j"
      );
      expect(jobSchedulerCtor).toHaveBeenCalledWith({ redisUrl: "redis://prod-host:6379" });
    });

    it("defaults REDIS_URL to redis://localhost:6379 unchanged when NODE_ENV=development and REDIS_URL is unset", () => {
      process.env.NODE_ENV = "development";

      const runtime = createNotifierRuntime();

      expect(runtime.redisUrl).toBe("redis://localhost:6379");
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("defaults REDIS_URL to redis://localhost:6379 unchanged when NODE_ENV=test and REDIS_URL is unset", () => {
      process.env.NODE_ENV = "test";

      const runtime = createNotifierRuntime();

      expect(runtime.redisUrl).toBe("redis://localhost:6379");
      expect(errorSpy).not.toHaveBeenCalled();
    });
  });
});
