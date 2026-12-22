import type { AvailabilityConfigV2, WeeklyScheduleService } from "@mbe/types";

/**
 * Test fixture: the PRD demo week as one default weekly schedule. Lunch Mon-Fri, Dinner Tue-Sun
 * closing later Fri-Sat, Brunch Sat-Sun.
 */
const SEATING = { version: 1, interval: 15 } as const;
const BOOKING_TYPES = ["online", "phone"] as const;

const rows = (
  prefix: string,
  venueServiceId: string,
  weekdays: readonly number[],
  opensAt: number,
  lastSeatingAt: number,
  closesAt: number
): WeeklyScheduleService[] =>
  weekdays.map((weekday) => ({
    id: `${prefix}-${weekday}`,
    weeklyScheduleId: "demo-regular",
    venueServiceId,
    weekday,
    opensAt,
    lastSeatingAt,
    closesAt,
    seating: SEATING,
    bookingTypes: [...BOOKING_TYPES],
  }));

export const DEMO_WEEK_CONFIG: AvailabilityConfigV2 = {
  venueServices: [
    { id: "demo-lunch", name: "Lunch", position: 0 },
    { id: "demo-dinner", name: "Dinner", position: 1 },
    { id: "demo-brunch", name: "Brunch", position: 2 },
  ],
  weeklySchedules: [{ id: "demo-regular", name: "Regular week", isDefault: true }],
  weeklyScheduleServices: [
    ...rows("demo-ss-lunch", "demo-lunch", [1, 2, 3, 4, 5], 690, 840, 900),
    ...rows("demo-ss-dinner", "demo-dinner", [2, 3, 4, 0], 1020, 1260, 1380),
    ...rows("demo-ss-dinner", "demo-dinner", [5, 6], 1020, 1320, 1440),
    ...rows("demo-ss-brunch", "demo-brunch", [6, 0], 600, 780, 840),
  ],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

export const DEMO_WEEK_TZ = "America/Los_Angeles";
/** A Monday, so the demo week's Monday (Lunch only) can be resolved. */
export const DEMO_WEEK_MONDAY = "2026-11-02";
