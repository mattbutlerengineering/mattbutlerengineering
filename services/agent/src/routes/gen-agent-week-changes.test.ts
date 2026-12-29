import { describe, it, expect } from "vitest";
import type { AvailabilityConfigV2 } from "@mbe/types";
import {
  describeWeekChanges,
  sectionIdsOf,
  weekChangesV2,
  type WeekChangeV2,
} from "./gen-agent-week-changes.js";

const dinnerOn = (weekdays: number[]): AvailabilityConfigV2["weeklyScheduleServices"] =>
  weekdays.map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "regular",
    venueServiceId: "svc-d",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1260,
    closesAt: 1350,
    seating: { version: 1, interval: 30 },
    bookingTypes: ["online"],
  }));

function config(overrides: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 {
  return {
    venueServices: [],
    weeklySchedules: [
      { id: "winter", name: "Winter Hours", isDefault: false },
      { id: "regular", name: "Regular Hours", isDefault: true },
    ],
    weeklyScheduleServices: [],
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

describe("describeWeekChanges (ADR-041 V2)", () => {
  it("names a seasonal schedule that ends, by the day regular hours take back over", () => {
    const change: WeekChangeV2 = { kind: "seasonalEnds", scheduleId: "winter", date: "2026-12-07" };

    const result = describeWeekChanges([change], config(), new Map());

    expect(result).toEqual([
      { change: "schedule_ends", date: "2026-12-07", schedule: "Winter Hours" },
    ]);
  });

  it("names regular hours resuming", () => {
    const change: WeekChangeV2 = {
      kind: "regularHours",
      scheduleId: "regular",
      date: "2026-12-10",
    };

    const result = describeWeekChanges([change], config(), new Map());

    expect(result).toEqual([
      { change: "regular_hours_resume", date: "2026-12-10", schedule: "Regular Hours" },
    ]);
  });

  it("falls back to the raw id for a schedule no longer in the config", () => {
    const change: WeekChangeV2 = { kind: "seasonalEnds", scheduleId: "gone", date: "2026-12-07" };

    const result = describeWeekChanges([change], config(), new Map());

    expect(result).toEqual([{ change: "schedule_ends", date: "2026-12-07", schedule: "gone" }]);
  });

  it.each(["exception", "block"] as const)(
    "reopens after a closed %s on the next day the venue has hours (#14836)",
    (source) => {
      // Closed Thursday to Saturday; the venue never opens on Sundays or Mondays.
      const dates = { startsOn: "2026-12-03", endsOn: "2026-12-05", source: "manual" as const };
      const cfg = config({
        venueServices: [{ id: "svc-d", name: "Dinner", position: 0 }],
        weeklyScheduleServices: dinnerOn([2, 3, 4, 5, 6]),
        dateExceptions: source === "exception" ? [{ ...dates, id: "c", kind: "closed" }] : [],
        availabilityBlocks:
          source === "block"
            ? [
                {
                  ...dates,
                  id: "c",
                  targetKind: "venue",
                  repeatWeekdays: [],
                  excludedDates: [],
                  window: null,
                },
              ]
            : [],
      });
      const reopens = weekChangesV2(cfg, "2026-12-02").filter((c) => c.kind === "reopen");
      expect(reopens).toEqual([{ kind: "reopen", ruleId: "c", date: "2026-12-08", source }]);
    }
  );

  it("does not look past the week after a closure for its reopening day", () => {
    const cfg = (endsOn: string) =>
      config({
        venueServices: [{ id: "svc-d", name: "Dinner", position: 0 }],
        // No regular hours at all: the only service is one special date.
        dateExceptions: [
          { id: "c", kind: "closed", startsOn: endsOn, endsOn, source: "manual" },
          {
            id: "open",
            kind: "different_hours",
            startsOn: "2026-12-04",
            endsOn: "2026-12-04",
            source: "manual",
            services: {
              version: 1,
              services: [
                {
                  venueServiceId: "svc-d",
                  opensAt: 1080,
                  lastSeatingAt: 1260,
                  closesAt: 1320,
                  seating: { version: 1, interval: 15 },
                  bookingTypes: ["online"],
                },
              ],
            },
          },
        ],
      });
    const reopens = (endsOn: string) =>
      weekChangesV2(cfg(endsOn), "2026-12-02").filter((c) => c.kind === "reopen");
    expect(reopens("2026-11-27")).toHaveLength(1);
    expect(reopens("2026-11-26")).toEqual([]);
    expect(reopens("0100-01-01")).toEqual([]);
  });

  it("describes date exceptions, blocks, and deduplicates reopens on the same day", () => {
    const cfg = config({
      venueServices: [{ id: "svc-d", name: "Dinner", position: 0 }],
      weeklyScheduleServices: dinnerOn([0, 1, 2, 3, 4, 5, 6]),
      dateExceptions: [
        {
          id: "e-closed",
          kind: "closed",
          startsOn: "2026-12-02",
          endsOn: "2026-12-02",
          source: "manual",
        },
        {
          id: "e-hours",
          kind: "different_hours",
          startsOn: "2026-12-04",
          endsOn: "2026-12-04",
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "svc-d",
                opensAt: 1080,
                lastSeatingAt: 1260,
                closesAt: 1320,
                seating: { version: 1, interval: 15 },
                bookingTypes: ["online"],
              },
            ],
          },
          source: "manual",
        },
      ],
      availabilityBlocks: [
        {
          id: "b-sec",
          targetKind: "section",
          sectionId: "sec-1",
          startsOn: "2026-12-03",
          endsOn: "2026-12-03",
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, from: 1080, to: 1200 },
          source: "manual",
        },
      ],
    });
    const rows = weekChangesV2(cfg, "2026-12-01");
    expect(describeWeekChanges(rows, cfg, new Map([["sec-1", "Patio"]]))).toEqual([
      { change: "closure", dates: ["2026-12-02"], scope: "whole_venue" },
      {
        change: "closure",
        dates: ["2026-12-03"],
        scope: "section",
        section: "Patio",
        from: "18:00",
        to: "20:00",
      },
      { change: "reopen", date: "2026-12-03" },
      {
        change: "special_hours",
        dates: ["2026-12-04"],
        services: [{ service: "Dinner", opens: "18:00", closes: "22:00" }],
      },
    ]);
  });
});

describe("sectionIdsOf (ADR-041 V2)", () => {
  const sectionBlock = (id: string, sectionId: string) =>
    ({
      id,
      targetKind: "section",
      sectionId,
      startsOn: "2026-12-01",
      endsOn: "2026-12-01",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual",
    }) as AvailabilityConfigV2["availabilityBlocks"][number];

  it("dedupes a section named by more than one block", () => {
    const changes: WeekChangeV2[] = [
      { kind: "closure", ruleId: "c1", dates: ["2026-12-01"], source: "block" },
      { kind: "closure", ruleId: "c2", dates: ["2026-12-02"], source: "block" },
    ];
    const cfg = config({
      availabilityBlocks: [sectionBlock("c1", "sec1"), sectionBlock("c2", "sec1")],
    });

    expect(sectionIdsOf(changes, cfg)).toEqual(["sec1"]);
  });

  it("ignores exceptions, reopens, and non-section blocks", () => {
    const changes: WeekChangeV2[] = [
      { kind: "reopen", ruleId: "c1", date: "2026-12-03", source: "exception" },
      { kind: "closure", ruleId: "c2", dates: ["2026-12-04"], source: "block" },
    ];
    const cfg = config({
      availabilityBlocks: [
        {
          id: "c2",
          targetKind: "venue",
          startsOn: "2026-12-04",
          endsOn: "2026-12-04",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });

    expect(sectionIdsOf(changes, cfg)).toEqual([]);
  });
});
