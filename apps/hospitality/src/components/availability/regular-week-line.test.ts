import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { DEMO_WEEK_CONFIG } from "../../utils/demo-week.fixture.js";
import { regularWeekLine, upcomingRegularWeek } from "./regular-week-line.js";

const TODAY = "2026-11-04";

const byName = (config: AvailabilityConfigV2, today = TODAY) =>
  Object.fromEntries(regularWeekLine(config, today).services.map((s) => [s.name, s]));

describe("regularWeekLine", () => {
  it("reads the demo week as each service's days, Monday first", () => {
    const services = byName(DEMO_WEEK_CONFIG);
    expect(services.Lunch?.days).toEqual([1, 2, 3, 4, 5]);
    expect(services.Dinner?.days).toEqual([2, 3, 4, 5, 6, 0]);
    expect(services.Brunch?.days).toEqual([6, 0]);
  });

  it("reads Dinner's base hours and later close on Fri and Sat", () => {
    const { Dinner } = byName(DEMO_WEEK_CONFIG);
    expect(Dinner).toMatchObject({ opensAt: 1020, lastSeatingAt: 1260 });
    expect(Dinner?.changes).toEqual([
      { weekdays: [5, 6], opensAt: 1020, lastSeatingAt: 1320, closesAt: 1440 },
    ]);
  });

  it("lists a change that moves only the closing", () => {
    const closeOnly: AvailabilityConfigV2 = {
      ...DEMO_WEEK_CONFIG,
      weeklyScheduleServices: DEMO_WEEK_CONFIG.weeklyScheduleServices.map((s) =>
        s.venueServiceId === "demo-dinner" && (s.weekday === 5 || s.weekday === 6)
          ? { ...s, lastSeatingAt: 1260, closesAt: 1440 }
          : s
      ),
    };
    const { Dinner, Lunch } = byName(closeOnly);
    expect(Dinner?.changes).toEqual([
      { weekdays: [5, 6], opensAt: 1020, lastSeatingAt: 1260, closesAt: 1440 },
    ]);
    expect(Lunch?.changes).toEqual([]);
  });

  it("is uniform when every service runs the same days with no different hours", () => {
    const uniform: AvailabilityConfigV2 = {
      ...DEMO_WEEK_CONFIG,
      venueServices: [DEMO_WEEK_CONFIG.venueServices[1]!],
      weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `u-${weekday}`,
        weeklyScheduleId: "demo-regular",
        venueServiceId: "demo-dinner",
        weekday,
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1380,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
      })),
    };
    const line = regularWeekLine(uniform, TODAY);
    expect(line.uniform).toBe(true);
    expect(line.services[0]?.days).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(regularWeekLine(DEMO_WEEK_CONFIG, TODAY).uniform).toBe(false);
  });

  it("ignores non-default schedules unless a use_schedule exception activates them", () => {
    const other: AvailabilityConfigV2 = {
      ...DEMO_WEEK_CONFIG,
      weeklySchedules: [
        ...DEMO_WEEK_CONFIG.weeklySchedules,
        { id: "holiday", name: "Holiday", isDefault: false },
      ],
    };
    expect(regularWeekLine(other, TODAY)).toEqual(regularWeekLine(DEMO_WEEK_CONFIG, TODAY));
    expect(
      regularWeekLine({ ...DEMO_WEEK_CONFIG, weeklyScheduleServices: [] }, TODAY).services
    ).toEqual([]);
  });

  it("reads the week in force today, not a future use_schedule transition", () => {
    const dated = datedConfig();
    expect(byName(dated, TODAY).Dinner?.changes.map((c) => c.weekdays)).toEqual([[5, 6]]);
    expect(Object.keys(byName(dated, "2026-12-01"))).toEqual(["Dinner"]);
    expect(byName(dated, "2026-12-01").Dinner?.changes).toEqual([]);
  });

  it("takes the shorter of two dated schedules that start on the same day (#14491)", () => {
    const dated = datedConfig();
    const change = { ...dated.dateExceptions[0]!, startsOn: "2026-12-01" };
    const month = { ...change, id: "month", scheduleId: "none", endsOn: "2026-12-31" };
    const week = { ...change, id: "week", endsOn: "2026-12-07" };
    const read = (dateExceptions: AvailabilityConfigV2["dateExceptions"]) =>
      Object.keys(
        byName(
          {
            ...dated,
            weeklySchedules: [
              ...dated.weeklySchedules,
              { id: "none", name: "None", isDefault: false },
            ],
            dateExceptions,
          },
          "2026-12-03"
        )
      );
    expect(read([month, week] as AvailabilityConfigV2["dateExceptions"])).toEqual(["Dinner"]);
    expect(read([week, month] as AvailabilityConfigV2["dateExceptions"])).toEqual(["Dinner"]);
  });
});

function datedConfig(): AvailabilityConfigV2 {
  return {
    ...DEMO_WEEK_CONFIG,
    weeklySchedules: [
      ...DEMO_WEEK_CONFIG.weeklySchedules,
      { id: "next", name: "Next", isDefault: false },
    ],
    weeklyScheduleServices: [
      ...DEMO_WEEK_CONFIG.weeklyScheduleServices,
      ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `next-${weekday}`,
        weeklyScheduleId: "next",
        venueServiceId: "demo-dinner",
        weekday,
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1380,
        seating: { version: 1 as const, interval: 15 },
        bookingTypes: ["online", "phone"] as ("online" | "phone")[],
      })),
    ],
    dateExceptions: [
      {
        id: "ex-next",
        kind: "use_schedule",
        startsOn: "2026-12-01",
        endsOn: null,
        scheduleId: "next",
        source: "manual",
      },
    ],
  };
}

describe("upcomingRegularWeek", () => {
  it("reads the next dated change as it will read on its first day", () => {
    const next = upcomingRegularWeek(datedConfig(), TODAY);
    expect(next?.startsOn).toBe("2026-12-01");
    expect(next?.endsOn).toBeNull();
    expect(next?.line.services.map((s) => s.name)).toEqual(["Dinner"]);
    expect(next?.line.services[0]?.changes).toEqual([]);
  });

  it("is null once the change is in force, and with none scheduled", () => {
    expect(upcomingRegularWeek(datedConfig(), "2026-12-01")).toBeNull();
    expect(upcomingRegularWeek(DEMO_WEEK_CONFIG, TODAY)).toBeNull();
  });
});
