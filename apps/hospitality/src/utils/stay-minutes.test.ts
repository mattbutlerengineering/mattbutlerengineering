import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { stayMinutesAt } from "./stay-minutes.js";

const start = new Date("2026-12-15T19:00:00.000Z");
const settings = { defaultReservationDuration: 120 };

// 2026-12-15 is a Tuesday.
const config: AvailabilityConfigV2 = {
  venueServices: [{ id: "svc-1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "week-1", name: "Regular week", isDefault: true }],
  weeklyScheduleServices: [
    {
      id: "week-1-tue",
      weeklyScheduleId: "week-1",
      venueServiceId: "svc-1",
      weekday: 2,
      opensAt: 1020,
      lastSeatingAt: 1230,
      closesAt: 1320,
      seating: { version: 1, interval: 15 },
      rules: {
        version: 1,
        durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 150 }],
      },
      bookingTypes: ["online", "phone"],
    },
  ],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

describe("stayMinutesAt (#15398)", () => {
  it("uses the venue's own booking length, before its hours have loaded too", () => {
    expect(stayMinutesAt({ config: null, settings, timeZone: "UTC" }, start, 2)).toBe(105);
    expect(stayMinutesAt({ config: null, settings: null, timeZone: null }, start, 2)).toBe(75);
  });

  it("uses the lengths of the service the party arrives in", () => {
    expect(stayMinutesAt({ config, settings, timeZone: "UTC" }, start, 2)).toBe(150);
  });
});
