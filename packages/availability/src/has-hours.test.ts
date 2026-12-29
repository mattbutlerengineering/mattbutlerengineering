import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { hasHoursOn } from "./has-hours.js";

// 2026-11-29 is a Sunday, 2026-11-30 a Monday.
const config: AvailabilityConfigV2 = {
  venueServices: [{ id: "svc", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "ws",
    venueServiceId: "svc",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1260,
    closesAt: 1350,
    seating: { version: 1, interval: 30 },
    bookingTypes: ["online"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

describe("hasHoursOn (#14836)", () => {
  it("is false on a weekday the venue never opens", () => {
    expect(hasHoursOn(config, "2026-11-29")).toBe(true);
    expect(hasHoursOn(config, "2026-11-30")).toBe(false);
  });

  it("reads the hours under a block, and none on a date closed by an exception", () => {
    const blocked: AvailabilityConfigV2 = {
      ...config,
      availabilityBlocks: [
        {
          id: "b",
          targetKind: "venue",
          startsOn: "2026-11-29",
          endsOn: "2026-11-29",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
      dateExceptions: [
        {
          id: "e",
          kind: "closed",
          startsOn: "2026-12-01",
          endsOn: "2026-12-01",
          source: "manual",
        },
      ],
    };
    expect(hasHoursOn(blocked, "2026-11-29")).toBe(true);
    expect(hasHoursOn(blocked, "2026-12-01")).toBe(false);
  });
});
