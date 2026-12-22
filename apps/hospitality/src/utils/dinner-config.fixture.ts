import type { AvailabilityConfigV2 } from "@mbe/types";

/** Test fixture: every day, one Dinner service 17:00 to 02:00 (runs past midnight). */
export const DINNER_CONFIG: AvailabilityConfigV2 = {
  venueServices: [{ id: "v1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "s1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `ss-${weekday}`,
    weeklyScheduleId: "s1",
    venueServiceId: "v1",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1380,
    closesAt: 1560,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

export const DINNER_TZ = "America/Los_Angeles";
