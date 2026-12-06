import { describe, expect, it } from "vitest";
import type { AvailabilityConfig } from "@mbe/types";
import { diffConfig } from "./availability-config-plan.js";
import { touchedIssues } from "./availability-touched-issues.js";

function scheduleService(id: string, closesAt: number) {
  return {
    id,
    scheduleId: "sch-1",
    venueServiceId: "vs-dinner",
    opensAt: 1020,
    lastSeatingAt: 1260,
    closesAt,
    seating: { version: 1 as const, interval: 15 },
    bookingTypes: ["online" as const, "phone" as const],
    weekdays: [],
    dayHours: { version: 1 as const, sets: [] },
  };
}

const BASE: AvailabilityConfig = {
  schedules: [{ id: "sch-1", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  scheduleServices: [scheduleService("ss-1", 1320), scheduleService("ss-2", 1200)],
  assignments: [
    { id: "as-1", scheduleId: "sch-1", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
  ],
  dateRules: [],
};

describe("touchedIssues", () => {
  it("keeps an issue on a row the change updates", () => {
    const next: AvailabilityConfig = {
      ...BASE,
      scheduleServices: [BASE.scheduleServices[0]!, scheduleService("ss-2", 1210)],
    };
    const diff = diffConfig(BASE, next);
    const issues = [{ path: "scheduleServices[1].closesAt", message: "bad" }];

    expect(touchedIssues(issues, next, diff)).toEqual(issues);
  });

  it("drops an issue on a row the change leaves alone", () => {
    const next: AvailabilityConfig = {
      ...BASE,
      scheduleServices: [BASE.scheduleServices[0]!, scheduleService("ss-2", 1210)],
    };
    const diff = diffConfig(BASE, next);
    const issues = [{ path: "scheduleServices[0].closesAt", message: "unrelated, pre-existing" }];

    expect(touchedIssues(issues, next, diff)).toEqual([]);
  });

  it("keeps an issue on a newly created row", () => {
    const next: AvailabilityConfig = {
      ...BASE,
      scheduleServices: [...BASE.scheduleServices, scheduleService("ss-3", 1100)],
    };
    const diff = diffConfig(BASE, next);
    const issues = [{ path: "scheduleServices[2].opensAt", message: "bad" }];

    expect(touchedIssues(issues, next, diff)).toEqual(issues);
  });

  it("drops an issue that names no row, since it cannot be about a touched one", () => {
    const next: AvailabilityConfig = {
      ...BASE,
      scheduleServices: [BASE.scheduleServices[0]!, scheduleService("ss-2", 1210)],
    };
    const diff = diffConfig(BASE, next);
    const issues = [{ path: "no_regular_schedule", message: "no regular schedule" }];

    expect(touchedIssues(issues, next, diff)).toEqual([]);
  });

  it("filters a mixed batch down to only the touched rows", () => {
    const next: AvailabilityConfig = {
      ...BASE,
      scheduleServices: [BASE.scheduleServices[0]!, scheduleService("ss-2", 1210)],
    };
    const diff = diffConfig(BASE, next);
    const touched = { path: "scheduleServices[1].closesAt", message: "touched" };
    const untouched = { path: "scheduleServices[0].closesAt", message: "untouched" };
    const rowless = { path: "no_regular_schedule", message: "rowless" };

    expect(touchedIssues([touched, untouched, rowless], next, diff)).toEqual([touched]);
  });
});
