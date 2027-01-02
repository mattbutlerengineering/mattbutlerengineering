import { describe, expect, it } from "vitest";
import type { RegularWeekLineService } from "../regular-week-line.js";
import { weekHoursRows } from "./hub-week-table.js";

const DINNER: RegularWeekLineService = {
  venueServiceId: "vs-dinner",
  name: "Dinner",
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1320,
  days: [1, 2, 3, 4, 5, 6, 0],
  changes: [],
};

const LUNCH: RegularWeekLineService = {
  venueServiceId: "vs-lunch",
  name: "Lunch",
  opensAt: 645,
  lastSeatingAt: 750,
  closesAt: 810,
  days: [1, 2, 3, 4, 5],
  changes: [],
};

const BRUNCH: RegularWeekLineService = {
  venueServiceId: "vs-brunch",
  name: "Brunch",
  opensAt: 360,
  lastSeatingAt: 750,
  closesAt: 810,
  days: [0],
  changes: [],
};

describe("weekHoursRows", () => {
  it("groups consecutive days that share the same services and hours", () => {
    expect(weekHoursRows([LUNCH, DINNER])).toEqual([
      {
        weekdays: [1, 2, 3, 4, 5],
        services: [
          {
            venueServiceId: "vs-lunch",
            name: "Lunch",
            opensAt: 645,
            lastSeatingAt: 750,
            closesAt: 810,
          },
          {
            venueServiceId: "vs-dinner",
            name: "Dinner",
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1320,
          },
        ],
      },
      {
        weekdays: [6, 0],
        services: [
          {
            venueServiceId: "vs-dinner",
            name: "Dinner",
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1320,
          },
        ],
      },
    ]);
  });

  it("splits a day whose hours differ, and marks a day with no service as closed", () => {
    const dinnerTue: RegularWeekLineService = {
      ...DINNER,
      days: [1, 2, 3, 4, 5],
      changes: [{ weekdays: [2], opensAt: 1020, lastSeatingAt: 1140, closesAt: 1200 }],
    };
    const rows = weekHoursRows([BRUNCH, LUNCH, dinnerTue]);
    expect(rows.map((row) => row.weekdays)).toEqual([[1], [2], [3, 4, 5], [6], [0]]);
    expect(rows[0]?.services.map((s) => s.name)).toEqual(["Lunch", "Dinner"]);
    expect(rows[1]?.services.find((s) => s.name === "Dinner")).toMatchObject({
      closesAt: 1200,
      lastSeatingAt: 1140,
    });
    expect(rows[3]?.services).toEqual([]);
    expect(rows[4]?.services.map((s) => s.name)).toEqual(["Brunch"]);
  });

  it("lists every weekday as closed when no service runs", () => {
    expect(weekHoursRows([])).toEqual([{ weekdays: [1, 2, 3, 4, 5, 6, 0], services: [] }]);
  });
});
