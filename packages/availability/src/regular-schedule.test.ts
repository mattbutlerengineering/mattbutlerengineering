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

  describe("with the next change already scheduled", () => {
    const SUMMER: WeeklySchedule = { id: "summer", name: "Summer", isDefault: false };
    const use = (id: string, scheduleId: string, startsOn: string, endsOn: string | null) =>
      ({ id, kind: "use_schedule", scheduleId, startsOn, endsOn, source: "manual" }) as const;
    // Scheduling summer ends the change before it on its eve.
    const chain = (...more: DateException[]): AvailabilityConfigV2 => ({
      ...config({}, [REGULAR, NEXT, SUMMER, { id: "patio", name: "Patio", isDefault: false }]),
      dateExceptions: [
        ...more,
        use("ex-next", "next", "2026-12-01", "2027-05-31"),
        use("ex-summer", "summer", "2027-06-01", null),
      ],
    });
    const on = (date: string, ...more: DateException[]) =>
      regularScheduleOn(chain(...more), date)?.id;

    it("keeps the change in force until the next one takes over", () => {
      expect(on("2026-11-30")).toBe("regular");
      expect(on("2027-03-01")).toBe("next");
      expect(on("2027-05-31")).toBe("next");
      expect(on("2027-06-01")).toBe("summer");
    });

    it("looks past a season that ends the same day, or anywhere else", () => {
      expect(on("2027-05-20", use("s", "patio", "2027-05-15", "2027-05-31"))).toBe("next");
      expect(on("2027-02-10", use("s", "patio", "2027-02-01", "2027-02-28"))).toBe("next");
      expect(on("2026-11-10", use("s", "patio", "2026-11-05", "2026-11-20"))).toBe("regular");
    });
  });

  it("takes a season that runs right up to the first switch, as its week is the last before it", () => {
    const season = { id: "holiday", name: "Holiday", isDefault: false };
    const base = config({ startsOn: "2027-01-01" }, [REGULAR, NEXT, season]);
    const withSeason: AvailabilityConfigV2 = {
      ...base,
      dateExceptions: [
        ...base.dateExceptions,
        {
          id: "s",
          kind: "use_schedule",
          startsOn: "2026-12-01",
          endsOn: "2026-12-31",
          scheduleId: "holiday",
          source: "manual",
        },
      ],
    };
    expect(regularScheduleOn(withSeason, "2026-11-30")).toEqual(REGULAR);
    expect(regularScheduleOn(withSeason, "2026-12-28")).toEqual(season);
    expect(regularScheduleOn(withSeason, "2027-01-01")).toEqual(NEXT);
  });

  it("is null when the venue has no schedule", () => {
    expect(regularScheduleOn(config({}, []), "2026-12-05")).toBeNull();
  });
});
