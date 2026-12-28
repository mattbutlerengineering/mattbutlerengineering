import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2, DateException, WeeklySchedule } from "@mbe/types";
import { regularScheduleOn } from "./regular-schedule.js";

const REGULAR: WeeklySchedule = { id: "regular", name: "Regular week", isDefault: true };
const NEXT: WeeklySchedule = { id: "next", name: "Next", isDefault: false };

function config(
  exception: Partial<Extract<DateException, { kind: "use_schedule" }>> = {},
  schedules: WeeklySchedule[] = [REGULAR, NEXT]
): AvailabilityConfigV2 {
  return {
    venueServices: [],
    weeklySchedules: schedules,
    weeklyScheduleServices: [],
    dateExceptions: [
      {
        id: "ex",
        kind: "use_schedule",
        startsOn: "2026-12-01",
        endsOn: null,
        scheduleId: "next",
        source: "manual",
        ...exception,
      },
    ],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  };
}

describe("regularScheduleOn", () => {
  it("is the default week until an open-ended change starts, then the changed one", () => {
    expect(regularScheduleOn(config(), "2026-11-30")).toEqual(REGULAR);
    expect(regularScheduleOn(config(), "2026-12-01")).toEqual(NEXT);
  });

  it("stays the default through a season, a removed change or an archived schedule", () => {
    const on = "2026-12-05";
    expect(regularScheduleOn(config({ endsOn: "2026-12-31" }), on)).toEqual(REGULAR);
    expect(regularScheduleOn(config({ deletedAt: "2026-12-02T00:00:00Z" }), on)).toEqual(REGULAR);
    const archived = { ...NEXT, archivedAt: "2026-12-02T00:00:00Z" };
    expect(regularScheduleOn(config({}, [REGULAR, archived]), on)).toEqual(REGULAR);
  });

  it("is null when the venue has no schedule", () => {
    expect(regularScheduleOn(config({}, []), "2026-12-05")).toBeNull();
  });
});
