import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  WeeklyScheduleService,
} from "@mbe/types";

export const TEST_TZ = "America/Los_Angeles";

const weekdayRow = (
  id: string,
  venueServiceId: string,
  weekday: number,
  opensAt: number,
  lastSeatingAt: number,
  closesAt: number
): WeeklyScheduleService => ({
  id,
  weeklyScheduleId: "sched-1",
  venueServiceId,
  weekday,
  opensAt,
  lastSeatingAt,
  closesAt,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
});

export function fixtureConfigV2(
  options: {
    readonly dateExceptions?: readonly DateException[];
    readonly availabilityBlocks?: readonly AvailabilityBlock[];
    readonly weekdays?: readonly number[];
    /** Last seating and close of dinner, in service-day minutes: 1440 and up is after midnight. */
    readonly dinnerEnds?: { readonly lastSeatingAt: number; readonly closesAt: number };
  } = {}
): AvailabilityConfigV2 {
  const weekdays = options.weekdays ?? [1, 2, 3, 4, 5]; // Mon-Fri
  const dinner = options.dinnerEnds ?? { lastSeatingAt: 1290, closesAt: 1380 };
  return {
    venueServices: [
      { id: "vs-lunch", name: "Lunch", position: 0 },
      { id: "vs-dinner", name: "Dinner", position: 1 },
    ],
    weeklySchedules: [{ id: "sched-1", name: "Regular week", isDefault: true }],
    weeklyScheduleServices: [
      ...weekdays.map((w) => weekdayRow(`ss-lunch-${w}`, "vs-lunch", w, 690, 840, 900)),
      ...weekdays.map((w) =>
        weekdayRow(`ss-dinner-${w}`, "vs-dinner", w, 1020, dinner.lastSeatingAt, dinner.closesAt)
      ),
    ],
    dateExceptions: [...(options.dateExceptions ?? [])],
    availabilityBlocks: [...(options.availabilityBlocks ?? [])],
    availabilityBlockTables: [],
  };
}
