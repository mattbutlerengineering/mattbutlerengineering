import type { AvailabilityConfigV2 } from "@mbe/types";
import { describe, expect, it } from "vitest";
import { validateConfigV2 } from "../validate-config-v2.js";

const DINNER_ROW = {
  id: "wss-dinner-fri",
  weeklyScheduleId: "ws-default",
  venueServiceId: "vs-dinner",
  weekday: 5,
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1380,
  seating: { version: 1 as const, interval: 15 },
  bookingTypes: ["online" as const, "phone" as const],
};

const LUNCH_ROW = {
  id: "wss-lunch-fri",
  weeklyScheduleId: "ws-default",
  venueServiceId: "vs-lunch",
  weekday: 5,
  opensAt: 690,
  lastSeatingAt: 840,
  closesAt: 900,
  seating: { version: 1 as const, interval: 15 },
  bookingTypes: ["online" as const, "phone" as const],
};

function baseConfig(overrides: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 {
  return {
    venueServices: [
      { id: "vs-lunch", name: "Lunch", position: 0 },
      { id: "vs-dinner", name: "Dinner", position: 1 },
    ],
    weeklySchedules: [
      { id: "ws-default", name: "Regular week", isDefault: true },
      { id: "ws-summer", name: "Summer", isDefault: false },
      { id: "ws-winter", name: "Winter", isDefault: false },
    ],
    weeklyScheduleServices: [LUNCH_ROW, DINNER_ROW],
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

describe("validateConfigV2", () => {
  describe("default weekly schedule invariants", () => {
    it("accepts a valid V2 configuration", () => {
      expect(validateConfigV2(baseConfig())).toEqual([]);
    });

    it("refuses a config with no live default WeeklySchedule", () => {
      const issues = validateConfigV2(
        baseConfig({
          weeklySchedules: [
            { id: "ws-1", name: "Regular", isDefault: true, archivedAt: "2027-01-01T00:00:00Z" },
            { id: "ws-2", name: "Summer", isDefault: false },
          ],
        })
      );
      expect(issues.map((i) => i.code)).toContain("no_default_schedule");
    });

    it("refuses multiple live default WeeklySchedules", () => {
      const issues = validateConfigV2(
        baseConfig({
          weeklySchedules: [
            { id: "ws-1", name: "Default 1", isDefault: true },
            { id: "ws-2", name: "Default 2", isDefault: true },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "weeklySchedules[1].isDefault",
          code: "multiple_default_schedules",
        }),
      ]);
    });
  });

  describe("DateException laminar interval invariant (E1, E2, E3)", () => {
    it("accepts strictly nested exceptions (Jul 4 ⊂ Jul 4..7 ⊂ Jun 1..Aug 31 ⊂ May 1..∞)", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-may-open",
              kind: "use_schedule",
              startsOn: "2027-05-01",
              endsOn: null,
              scheduleId: "ws-winter",
              source: "manual",
            },
            {
              id: "de-summer",
              kind: "use_schedule",
              startsOn: "2027-06-01",
              endsOn: "2027-08-31",
              scheduleId: "ws-summer",
              source: "manual",
            },
            {
              id: "de-jul4-week",
              kind: "closed",
              startsOn: "2027-07-04",
              endsOn: "2027-07-07",
              source: "holiday",
            },
            {
              id: "de-jul4-special",
              kind: "different_hours",
              startsOn: "2027-07-04",
              endsOn: "2027-07-04",
              services: {
                version: 1,
                services: [
                  {
                    venueServiceId: "vs-dinner",
                    opensAt: 960,
                    lastSeatingAt: 1200,
                    closesAt: 1320,
                    seating: { version: 1, interval: 30 },
                    bookingTypes: ["online", "phone"],
                  },
                ],
              },
              source: "holiday",
            },
          ],
        })
      );
      expect(issues).toEqual([]);
    });

    it("refuses identical single-date spans regardless of kind (exception_conflict)", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-1",
              kind: "different_hours",
              startsOn: "2027-12-24",
              endsOn: "2027-12-24",
              services: { version: 1, services: [] },
              source: "holiday",
            },
            {
              id: "de-2",
              kind: "closed",
              startsOn: "2027-12-24",
              endsOn: "2027-12-24",
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          code: "exception_conflict",
          exceptionIds: ["de-1", "de-2"],
          firstConflictDate: "2027-12-24",
        }),
      ]);
    });

    it("refuses identical multi-day spans (exception_conflict)", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-a",
              kind: "closed",
              startsOn: "2027-07-01",
              endsOn: "2027-07-07",
              source: "manual",
            },
            {
              id: "de-b",
              kind: "use_schedule",
              startsOn: "2027-07-01",
              endsOn: "2027-07-07",
              scheduleId: "ws-summer",
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          code: "exception_conflict",
          exceptionIds: ["de-a", "de-b"],
          firstConflictDate: "2027-07-01",
        }),
      ]);
    });

    it("refuses crossing (partially overlapping) bounded ranges (exception_conflict)", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-early",
              kind: "use_schedule",
              startsOn: "2027-06-01",
              endsOn: "2027-07-15",
              scheduleId: "ws-summer",
              source: "manual",
            },
            {
              id: "de-late",
              kind: "use_schedule",
              startsOn: "2027-07-01",
              endsOn: "2027-08-31",
              scheduleId: "ws-winter",
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          code: "exception_conflict",
          exceptionIds: ["de-early", "de-late"],
          firstConflictDate: "2027-07-01",
        }),
      ]);
    });

    it("refuses crossing bounded range against an open-ended use_schedule (exception_conflict)", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-open",
              kind: "use_schedule",
              startsOn: "2027-06-01",
              endsOn: null,
              scheduleId: "ws-summer",
              source: "manual",
            },
            {
              id: "de-cross",
              kind: "closed",
              startsOn: "2027-05-15",
              endsOn: "2027-06-15",
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          code: "exception_conflict",
          exceptionIds: ["de-open", "de-cross"],
          firstConflictDate: "2027-06-01",
        }),
      ]);
    });

    it("refuses a second open-ended use_schedule even when strictly nested (E2)", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-open-1",
              kind: "use_schedule",
              startsOn: "2027-05-01",
              endsOn: null,
              scheduleId: "ws-summer",
              source: "manual",
            },
            {
              id: "de-open-2",
              kind: "use_schedule",
              startsOn: "2027-09-01",
              endsOn: null,
              scheduleId: "ws-winter",
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          code: "exception_conflict",
          exceptionIds: ["de-open-1", "de-open-2"],
          firstConflictDate: "2027-09-01",
        }),
      ]);
    });

    it("refuses pacingCap on a multi-day different_hours range", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-range-pace",
              kind: "different_hours",
              startsOn: "2027-07-01",
              endsOn: "2027-07-03",
              services: null,
              pacingCap: 8,
              source: "tonight",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "dateExceptions[0].pacingCap",
          code: "pacing_cap_single_date_only",
        }),
      ]);
    });

    it("refuses pacingCap passed on a closed DateException", () => {
      const raw = {
        ...baseConfig(),
        dateExceptions: [
          {
            id: "de-closed-pace",
            kind: "closed",
            startsOn: "2027-07-04",
            endsOn: "2027-07-04",
            pacingCap: 6,
            source: "manual",
          },
        ],
      };
      const issues = validateConfigV2(raw);
      expect(issues).toEqual([
        expect.objectContaining({
          path: "dateExceptions[0].pacingCap",
          code: "pacing_cap_different_hours_only",
        }),
      ]);
    });

    it("refuses services: null different_hours (e.g. pacingCap) nested inside a closed range (cannot_modify_closed_date)", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-closed-week",
              kind: "closed",
              startsOn: "2027-07-01",
              endsOn: "2027-07-07",
              source: "holiday",
            },
            {
              id: "de-pace-inside",
              kind: "different_hours",
              startsOn: "2027-07-04",
              endsOn: "2027-07-04",
              services: null,
              pacingCap: 6,
              source: "tonight",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "dateExceptions[1]",
          code: "cannot_modify_closed_date",
          conflictWithId: "de-closed-week",
          firstConflictDate: "2027-07-04",
        }),
      ]);
    });

    it("refuses services: null different_hours when neither pacingCap nor bookingOpensAt is set", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-empty",
              kind: "different_hours",
              startsOn: "2027-07-04",
              endsOn: "2027-07-04",
              services: null,
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "dateExceptions[0].services",
          code: "different_hours_empty",
        }),
      ]);
    });

    it("ignores soft-deleted DateExceptions when checking laminar conflicts", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-deleted",
              kind: "closed",
              startsOn: "2027-07-04",
              endsOn: "2027-07-04",
              source: "holiday",
              deletedAt: "2027-01-02T00:00:00.000Z",
            },
            {
              id: "de-live",
              kind: "closed",
              startsOn: "2027-07-04",
              endsOn: "2027-07-04",
              source: "holiday",
            },
          ],
        })
      );
      expect(issues).toEqual([]);
    });
  });

  describe("AvailabilityBlock cross-target coexistence and same-target conflict refusal", () => {
    it("accepts cross-target blocks (venue + service + channel + section + table) on the same date and window", () => {
      const issues = validateConfigV2(
        baseConfig({
          availabilityBlocks: [
            {
              id: "blk-venue",
              targetKind: "venue",
              startsOn: "2027-03-15",
              endsOn: "2027-03-15",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 840, to: 960 },
              source: "manual",
            },
            {
              id: "blk-service",
              targetKind: "service",
              venueServiceId: "vs-dinner",
              startsOn: "2027-03-15",
              endsOn: "2027-03-15",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            {
              id: "blk-channel",
              targetKind: "channel",
              channels: ["online"],
              startsOn: "2027-03-15",
              endsOn: "2027-03-15",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "pause",
            },
            {
              id: "blk-section",
              targetKind: "section",
              sectionId: "sec-patio",
              startsOn: "2027-03-15",
              endsOn: "2027-03-15",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            {
              id: "blk-table",
              targetKind: "table",
              tableIds: ["t1", "t2"],
              startsOn: "2027-03-15",
              endsOn: "2027-03-15",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([]);
    });

    it("refuses overlapping same-target venue blocks with conflict metadata (block_conflict)", () => {
      const issues = validateConfigV2(
        baseConfig({
          availabilityBlocks: [
            {
              id: "blk-v1",
              targetKind: "venue",
              startsOn: "2027-03-10",
              endsOn: "2027-03-20",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 600, to: 900 },
              source: "manual",
            },
            {
              id: "blk-v2",
              targetKind: "venue",
              startsOn: "2027-03-15",
              endsOn: "2027-03-25",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 800, to: 1100 },
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          code: "block_conflict",
          blockIds: ["blk-v1", "blk-v2"],
          firstConflictDate: "2027-03-15",
          overlapWindow: { from: 800, to: 900 },
        }),
      ]);
    });

    it("refuses overlapping same-target service, channel, section, and table blocks", () => {
      const issues = validateConfigV2(
        baseConfig({
          availabilityBlocks: [
            // Service overlap
            {
              id: "blk-s1",
              targetKind: "service",
              venueServiceId: "vs-dinner",
              startsOn: "2027-04-01",
              endsOn: "2027-04-05",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            {
              id: "blk-s2",
              targetKind: "service",
              venueServiceId: "vs-dinner",
              startsOn: "2027-04-03",
              endsOn: "2027-04-08",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 1020, to: 1200 },
              source: "manual",
            },
            // Channel overlap (online shared)
            {
              id: "blk-c1",
              targetKind: "channel",
              channels: ["online", "phone"],
              startsOn: "2027-05-01",
              endsOn: null,
              repeatWeekdays: [1],
              excludedDates: [],
              window: null,
              source: "pause",
            },
            {
              id: "blk-c2",
              targetKind: "channel",
              channels: ["online"],
              startsOn: "2027-05-03", // Monday
              endsOn: "2027-05-03",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            // Section overlap
            {
              id: "blk-sec1",
              targetKind: "section",
              sectionId: "sec-patio",
              startsOn: "2027-06-01",
              endsOn: "2027-06-10",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            {
              id: "blk-sec2",
              targetKind: "section",
              sectionId: "sec-patio",
              startsOn: "2027-06-05",
              endsOn: "2027-06-05",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            // Table overlap via availabilityBlockTables join rows
            {
              id: "blk-t1",
              targetKind: "table",
              tableIds: ["t1", "t2"],
              startsOn: "2027-07-01",
              endsOn: "2027-07-01",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            {
              id: "blk-t2",
              targetKind: "table",
              tableIds: [],
              startsOn: "2027-07-01",
              endsOn: "2027-07-01",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 1100, to: 1200 },
              source: "manual",
            },
          ],
          availabilityBlockTables: [{ blockId: "blk-t2", tableId: "t2" }],
        })
      );

      const conflicts = issues.filter((i) => i.code === "block_conflict");
      expect(conflicts).toHaveLength(4);
      expect(conflicts.map((c) => c.blockIds)).toEqual([
        ["blk-s1", "blk-s2"],
        ["blk-c1", "blk-c2"],
        ["blk-sec1", "blk-sec2"],
        ["blk-t1", "blk-t2"],
      ]);
    });

    it("accepts same-target blocks that are disjoint by window, excludedDates, or repeatWeekdays", () => {
      const issues = validateConfigV2(
        baseConfig({
          availabilityBlocks: [
            // Touching windows on same date [600, 720) and [720, 840)
            {
              id: "blk-touch-1",
              targetKind: "venue",
              startsOn: "2027-08-01",
              endsOn: "2027-08-01",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 600, to: 720 },
              source: "manual",
            },
            {
              id: "blk-touch-2",
              targetKind: "venue",
              startsOn: "2027-08-01",
              endsOn: "2027-08-01",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 720, to: 840 },
              source: "manual",
            },
            // Repeating Mondays with 2027-09-06 excluded vs single-date block on 2027-09-06
            {
              id: "blk-rep",
              targetKind: "service",
              venueServiceId: "vs-lunch",
              startsOn: "2027-09-01",
              endsOn: "2027-09-30",
              repeatWeekdays: [1],
              excludedDates: ["2027-09-06"],
              window: null,
              source: "manual",
            },
            {
              id: "blk-override-date",
              targetKind: "service",
              venueServiceId: "vs-lunch",
              startsOn: "2027-09-06",
              endsOn: "2027-09-06",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 720, to: 840 },
              source: "manual",
            },
            // Disjoint weekdays on same target
            {
              id: "blk-tue",
              targetKind: "channel",
              channels: ["online"],
              startsOn: "2027-10-01",
              endsOn: null,
              repeatWeekdays: [2],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            {
              id: "blk-wed",
              targetKind: "channel",
              channels: ["online"],
              startsOn: "2027-10-01",
              endsOn: null,
              repeatWeekdays: [3],
              excludedDates: [],
              window: null,
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([]);
    });
  });

  describe("service hours and range checks", () => {
    it("refuses overlapping services on the same weekday of a WeeklySchedule", () => {
      const issues = validateConfigV2(
        baseConfig({
          weeklyScheduleServices: [
            LUNCH_ROW,
            { ...DINNER_ROW, opensAt: 870 }, // overlaps Lunch (690-900) on weekday 5
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "weeklyScheduleServices[1].opensAt",
          code: "overlap",
          weekday: 5,
        }),
      ]);
    });

    it("refuses endsOn < startsOn and window.to <= window.from", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-bad-range",
              kind: "closed",
              startsOn: "2027-07-10",
              endsOn: "2027-07-05",
              source: "manual",
            },
          ],
          availabilityBlocks: [
            {
              id: "blk-bad-win",
              targetKind: "venue",
              startsOn: "2027-08-01",
              endsOn: "2027-08-01",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 900, to: 900 },
              source: "manual",
            },
          ],
        })
      );
      expect(issues.map((i) => i.code)).toEqual(["ends_before_start", "window_ends_before_start"]);
    });
  });

  describe("per-service partyRange tightening invariant (#12842)", () => {
    it("refuses partyRange.max above venueMaxPartySize on WeeklyScheduleService", () => {
      const issues = validateConfigV2(
        baseConfig({
          weeklyScheduleServices: [
            {
              ...LUNCH_ROW,
              rules: { version: 1, partyRange: { min: 2, max: 10 } },
            },
            DINNER_ROW,
          ],
        }),
        { venueMaxPartySize: 8 }
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "weeklyScheduleServices[0].rules.partyRange.max",
          code: "party_range_exceeds_venue_max",
          limit: 8,
        }),
      ]);
    });

    it("refuses partyRange.max above venueMaxPartySize on DateException different_hours services", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-valentine",
              kind: "different_hours",
              startsOn: "2027-02-14",
              endsOn: "2027-02-14",
              services: {
                version: 1,
                services: [
                  {
                    venueServiceId: "vs-dinner",
                    opensAt: 1020,
                    lastSeatingAt: 1260,
                    closesAt: 1380,
                    seating: { version: 1, interval: 15 },
                    bookingTypes: ["online", "phone"],
                    rules: { version: 1, partyRange: { max: 12 } },
                  },
                ],
              },
              source: "manual",
            },
          ],
        }),
        { venueMaxPartySize: 8 }
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "dateExceptions[0].services.services[0].rules.partyRange.max",
          code: "party_range_exceeds_venue_max",
        }),
      ]);
    });

    it("accepts partyRange.max equal to or below venueMaxPartySize", () => {
      const issues = validateConfigV2(
        baseConfig({
          weeklyScheduleServices: [
            {
              ...LUNCH_ROW,
              rules: { version: 1, partyRange: { min: 2, max: 8 } },
            },
            DINNER_ROW,
          ],
        }),
        { venueMaxPartySize: 8 }
      );
      expect(issues).toEqual([]);
    });
  });

  describe("calendar-impossible dates", () => {
    it("refuses calendar-impossible startsOn and endsOn on live DateExceptions", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-bad",
              kind: "closed",
              startsOn: "2026-02-31",
              endsOn: "2026-04-31",
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: "dateExceptions[0].startsOn",
            code: "invalid",
          }),
          expect.objectContaining({
            path: "dateExceptions[0].endsOn",
            code: "invalid",
          }),
        ])
      );
      expect(issues.some((i) => i.code === "ends_before_start")).toBe(false);
    });

    it("refuses calendar-impossible startsOn, endsOn, and excludedDates on live AvailabilityBlocks", () => {
      const issues = validateConfigV2(
        baseConfig({
          availabilityBlocks: [
            {
              id: "blk-bad",
              targetKind: "venue",
              startsOn: "2026-02-29",
              endsOn: "2026-06-31",
              repeatWeekdays: [],
              excludedDates: ["2026-03-15", "2026-04-31"],
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([
        expect.objectContaining({
          path: "availabilityBlocks[0].startsOn",
          code: "invalid",
        }),
        expect.objectContaining({
          path: "availabilityBlocks[0].endsOn",
          code: "invalid",
        }),
        expect.objectContaining({
          path: "availabilityBlocks[0].excludedDates[1]",
          code: "invalid",
        }),
      ]);
    });

    it("accepts valid leap-day dates and ignores soft-deleted rows", () => {
      const issues = validateConfigV2(
        baseConfig({
          dateExceptions: [
            {
              id: "de-leap",
              kind: "closed",
              startsOn: "2028-02-29",
              endsOn: "2028-02-29",
              source: "manual",
            },
            {
              id: "de-deleted-bad",
              kind: "closed",
              startsOn: "2026-02-31",
              endsOn: "2026-02-31",
              source: "manual",
              deletedAt: "2026-01-01T00:00:00.000Z",
            },
          ],
          availabilityBlocks: [
            {
              id: "blk-leap",
              targetKind: "venue",
              startsOn: "2028-02-29",
              endsOn: "2028-02-29",
              repeatWeekdays: [],
              excludedDates: [],
              source: "manual",
            },
          ],
        })
      );
      expect(issues).toEqual([]);
    });
  });
});
