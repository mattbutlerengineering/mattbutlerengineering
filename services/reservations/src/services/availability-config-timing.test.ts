import { describe, expect, it, vi } from "vitest";
import { storeClientOf } from "../test/store-client.js";

vi.mock("./database.js", () => ({ prisma: {} }));

const { getAvailabilityConfig } = await import("./availability-config.js");
const { createStepTrace, SLOW_CONFIG_READ_MS, SLOW_CONFIG_READ_MSG } =
  await import("./availability-config-timing.js");

const NOW = new Date("2026-10-25T19:00:00.000Z");

const rows = () => ({
  venueService: { findMany: vi.fn(async () => []) },
  weeklySchedule: { findMany: vi.fn(async () => []) },
  weeklyScheduleService: { findMany: vi.fn(async () => []) },
  dateException: { findMany: vi.fn(async () => []) },
  availabilityBlock: { findMany: vi.fn(async () => []) },
  availabilityChange: { findFirst: vi.fn(async () => null) },
  venue: {
    findUnique: vi.fn(async () => ({
      ianaTimezone: "America/Los_Angeles",
      settings: {},
      operatingHours: { friday: { open: "17:00", close: "22:00" } },
      availabilityVersion: 0,
    })),
  },
});

/** A clock that moves `stepMs` on every read, so each timed step lasts `stepMs`. */
const steppingClock = (stepMs: number) => {
  let t = 0;
  return () => (t += stepMs);
};

describe("getAvailabilityConfig timing", () => {
  it("logs one line with per-step durations and the venue id when the read is slow", async () => {
    const log = vi.fn();
    const trace = createStepTrace("venue-1", {
      now: steppingClock(SLOW_CONFIG_READ_MS),
      log,
    });

    await getAvailabilityConfig("venue-1", NOW, storeClientOf(rows()), trace);

    expect(log).toHaveBeenCalledTimes(1);
    const [fields, msg] = log.mock.calls[0]!;
    expect(msg).toBe(SLOW_CONFIG_READ_MSG);
    expect(Object.keys(fields).sort()).toEqual(["steps", "totalMs", "venueId"]);
    expect(fields.venueId).toBe("venue-1");
    expect(Object.keys(fields.steps)).toEqual([
      "txStart",
      "venueLoad",
      "storedConfigLoad",
      "changeLookup",
      "commit",
    ]);
    expect(fields.totalMs).toBeGreaterThanOrEqual(SLOW_CONFIG_READ_MS);
  });

  it("logs nothing when the read is fast", async () => {
    const log = vi.fn();
    const trace = createStepTrace("venue-1", { now: steppingClock(1), log });

    await getAvailabilityConfig("venue-1", NOW, storeClientOf(rows()), trace);

    expect(log).not.toHaveBeenCalled();
  });

  it("leaves the response and the query order unchanged", async () => {
    const plain = rows();
    const timed = rows();
    const a = await getAvailabilityConfig("venue-1", NOW, storeClientOf(plain));
    const b = await getAvailabilityConfig(
      "venue-1",
      NOW,
      storeClientOf(timed),
      createStepTrace("venue-1", { now: steppingClock(5000), log: vi.fn() })
    );

    expect(b).toEqual(a);
    expect(timed.venue.findUnique.mock.calls).toEqual(plain.venue.findUnique.mock.calls);
    expect(timed.weeklySchedule.findMany.mock.calls).toEqual(
      plain.weeklySchedule.findMany.mock.calls
    );
  });
});
