import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2, WeeklyScheduleService } from "@mbe/types";
import { draftService } from "../availability/quick-setup-demo.fixture.js";
import { launchHoursChanges } from "./launch-hours.js";

const row = (id: string, venueServiceId: string, weekday: number): WeeklyScheduleService => ({
  id,
  weeklyScheduleId: "legacy-schedule",
  venueServiceId,
  weekday,
  opensAt: 17 * 60,
  lastSeatingAt: 20 * 60 + 30,
  closesAt: 22 * 60,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
});

const derived: AvailabilityConfigV2 = {
  venueServices: [
    { id: "legacy-s1", name: "Service 1", position: 0 },
    { id: "legacy-s2", name: "Service 2", position: 1 },
  ],
  weeklySchedules: [{ id: "legacy-schedule", name: "Regular week", isDefault: true }],
  weeklyScheduleServices: [row("legacy-r1", "legacy-s1", 1), row("legacy-r2", "legacy-s2", 1)],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const ids = () => {
  let n = 0;
  return () => `new-${++n}`;
};

describe("launchHoursChanges", () => {
  it("replaces the derived week's rows with the typed services, keeping each one's last seating", () => {
    const draft = {
      days: [1],
      services: [
        draftService("a", "Lunch", ["11:30", "14:00", "15:00"]),
        draftService("b", "Dinner", ["17:00", "21:15", "22:00"]),
      ],
    };

    const changes = launchHoursChanges(draft, derived, ids());

    expect(changes.upsert.weeklySchedules?.map((s) => s.id)).toEqual(["legacy-schedule"]);
    expect(changes.upsert.venueServices?.map((s) => s.name)).toEqual(["Lunch", "Dinner"]);
    expect(
      changes.upsert.weeklyScheduleServices?.map((s) => [s.opensAt, s.lastSeatingAt, s.closesAt])
    ).toEqual([
      [11 * 60 + 30, 14 * 60, 15 * 60],
      [17 * 60, 21 * 60 + 15, 22 * 60],
    ]);
    expect(changes.remove.weeklyScheduleServices).toEqual(["legacy-r1", "legacy-r2"]);
  });

  it("removes a derived service the draft does not name and reuses one it does", () => {
    const draft = {
      days: [1],
      services: [draftService("a", "Service 2", ["17:00", "21:15", "22:00"])],
    };

    const changes = launchHoursChanges(draft, derived, ids());

    expect(changes.upsert.venueServices).toEqual([]);
    expect(changes.upsert.weeklyScheduleServices?.map((s) => s.venueServiceId)).toEqual([
      "legacy-s2",
    ]);
    expect(changes.remove.venueServices).toEqual(["legacy-s1"]);
  });
});
