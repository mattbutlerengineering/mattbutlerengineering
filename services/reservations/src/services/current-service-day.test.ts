import { describe, it, expect, vi, beforeEach } from "vitest";
import type * as Availability from "@mbe/availability";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn().mockResolvedValue({ ianaTimezone: "America/New_York" }) },
    },
  });
});
vi.mock("./availability-config-v2.js", () => ({ loadConfigStateV2: vi.fn() }));
// The venue's hours, as minutes since the service day's midnight.
const services = vi.hoisted(() => new Map<string, { opensAt: number; closesAt: number }[]>());
vi.mock("@mbe/availability", async (importOriginal) => {
  const real = await importOriginal<typeof Availability>();
  const resolveDaySummaryV2 = (_: unknown, date: string) => ({
    services: services.get(date) ?? [],
  });
  return {
    ...real,
    resolveDaySummaryV2,
    currentServiceDateV2: (_: unknown, now: Date) => {
      const { date, minute } = real.localDateTimeOf(now, "America/New_York");
      const open = (day: string, at: number) =>
        (services.get(day) ?? []).some((s) => s.opensAt <= at && at < s.closesAt);
      const yesterday = real.addDays(date, -1);
      return !open(date, minute) && open(yesterday, minute + 1440) ? yesterday : date;
    },
  };
});

import { serviceDayStart } from "./current-service-day.js";
import { loadConfigStateV2 } from "./availability-config-v2.js";

const start = async (now: string) => (await serviceDayStart("v1", new Date(now))).toISOString();

describe("serviceDayStart (#14326)", () => {
  beforeEach(() => {
    services.clear();
    vi.mocked(loadConfigStateV2).mockResolvedValue({
      timezone: "America/New_York",
      effective: { availabilityBlocks: [] },
      sectionMembership: new Map(),
    } as never);
  });

  it("is local midnight when no service ran past it", async () => {
    services.set("2026-06-04", [{ opensAt: 1020, closesAt: 1320 }]);
    expect(await start("2026-06-05T22:00:00Z")).toBe("2026-06-05T04:00:00.000Z");
  });

  it("keeps a late service's list until it closes, then starts afresh from that moment", async () => {
    // Friday's service runs 17:00 to 02:00.
    services.set("2026-06-05", [{ opensAt: 1020, closesAt: 1560 }]);
    expect(await start("2026-06-06T04:30:00Z")).toBe("2026-06-05T04:00:00.000Z");
    expect(await start("2026-06-06T22:00:00Z")).toBe("2026-06-06T06:00:00.000Z");
  });

  it("starts at today's opening when that comes before last night's close", async () => {
    services.set("2026-06-05", [{ opensAt: 1020, closesAt: 1440 + 600 }]);
    services.set("2026-06-06", [{ opensAt: 480, closesAt: 1320 }]);
    expect(await start("2026-06-06T13:00:00Z")).toBe("2026-06-06T12:00:00.000Z");
  });

  it("never starts later than now, between two services that both run past midnight", async () => {
    services.set("2026-06-05", [
      { opensAt: 1320, closesAt: 1440 },
      { opensAt: 1470, closesAt: 1560 },
    ]);
    expect(await start("2026-06-06T04:15:00Z")).toBe("2026-06-05T04:00:00.000Z");
  });

  it("uses the calendar day when the hours cannot be read", async () => {
    vi.mocked(loadConfigStateV2).mockResolvedValue(null);
    expect(await start("2026-06-06T03:00:00Z")).toBe("2026-06-05T04:00:00.000Z");
  });
});
