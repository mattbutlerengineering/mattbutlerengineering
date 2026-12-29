import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { servicesWithSeating } from "./add-seating.js";

const config = (over: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 => ({
  venueServices: [{ id: "dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws", name: "Regular", isDefault: true }],
  // 2026-12-01 is a Tuesday.
  weeklyScheduleServices: [
    {
      id: "wss",
      weeklyScheduleId: "ws",
      venueServiceId: "dinner",
      weekday: 2,
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1320,
      seating: { version: 1, interval: 60 },
      bookingTypes: ["online"],
    },
  ],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
  ...over,
});

describe("servicesWithSeating", () => {
  it("lists the service's own times plus the new one, and opens long enough to seat it", () => {
    expect(servicesWithSeating(config(), "2026-12-01", 1290)).toEqual({
      minute: 1290,
      services: [
        {
          venueServiceId: "dinner",
          opensAt: 1020,
          lastSeatingAt: 1290,
          closesAt: 1350,
          seating: { version: 1, fixed: [1020, 1080, 1140, 1200, 1260, 1290] },
          bookingTypes: ["online"],
        },
      ],
    });
  });

  it("counts an after-midnight time as the end of a late night", () => {
    const late = config();
    const [dinner] = late.weeklyScheduleServices;
    const added = servicesWithSeating(
      {
        ...late,
        weeklyScheduleServices: [{ ...dinner!, lastSeatingAt: 1440, closesAt: 1500 }],
      },
      "2026-12-01",
      30
    );
    expect(added?.minute).toBe(1470);
    expect(added?.services[0]).toMatchObject({ lastSeatingAt: 1470, closesAt: 1530 });
  });

  it("keeps a service closed for the day, so reopening it brings it back", () => {
    const [dinner] = config().weeklyScheduleServices;
    const lunch = {
      ...dinner!,
      id: "wss-lunch",
      venueServiceId: "lunch",
      opensAt: 690,
      lastSeatingAt: 810,
      closesAt: 840,
    };
    const added = servicesWithSeating(
      config({
        venueServices: [
          { id: "lunch", name: "Lunch", position: 0 },
          { id: "dinner", name: "Dinner", position: 1 },
        ],
        weeklyScheduleServices: [lunch, dinner!],
        availabilityBlocks: [
          {
            id: "b",
            targetKind: "service",
            venueServiceId: "lunch",
            startsOn: "2026-12-01",
            endsOn: "2026-12-01",
            window: null,
            source: "manual",
            repeatWeekdays: [],
            excludedDates: [],
          },
        ],
      }),
      "2026-12-01",
      1290
    );
    expect(added?.services.map((s) => [s.venueServiceId, s.lastSeatingAt])).toEqual([
      ["lunch", 810],
      ["dinner", 1290],
    ]);
  });

  it("has nothing to add to on a day without service", () => {
    expect(servicesWithSeating(config(), "2026-12-02", 1290)).toBeNull();
  });
});
