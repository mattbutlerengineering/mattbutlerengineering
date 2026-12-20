import type {
  AvailabilityConfig,
  AvailabilityConfigV2,
  DateRule,
  Schedule,
  ScheduleAssignment,
  ScheduleService,
  VenueService,
} from "@mbe/types";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addDays } from "../civil-date.js";
import { assertResolvedDayEquality } from "../config-fold-equality.js";
import { expandSectionBlocks } from "../expand-section-blocks.js";
import { expandSectionRules } from "../expand-section-rules.js";
import { foldV1ToV2, type SoftDeletedV1DateRule } from "../fold-v1-to-v2.js";
import { serviceDayInstant } from "../instant.js";
import { projectLegacyOperatingHoursV2 } from "../legacy-projection-v2.js";
import { runPipeline } from "../pipeline/run-pipeline.js";
import { resolveDay, type AvailabilitySnapshot } from "../resolve-day.js";
import {
  resolveDayV2,
  runPipelineV2,
  type AvailabilitySnapshotV2,
  type BookingSnapshotV2,
} from "../resolve-day-v2.js";
import type { BookingSnapshot, EngineTable } from "../slots.js";
import { validateConfigV2 } from "../validate-config-v2.js";

/**
 * ADR-041 Stage 2 (#12836) — First-written V1-vs-V2 equality suite.
 *
 * Verifies that for every V1 configuration (both targeted edge-case fixtures and
 * >=1,000 fast-check generated configs), folding V1 -> V2 produces:
 *   1. A configuration passing `validateConfigV2` with zero issues.
 *   2. Exact resolved-day equality across [today - 1, today + 366] (368 service dates).
 *   3. Exact `runPipeline` vs `runPipelineV2` parity (with the documented Tonight
 *      `close_early` Gate 5 `outside_service` -> Gate 6 `blocked` normalization).
 */

const TODAY = "2027-01-15";
const FROM_DATE = addDays(TODAY, -1); // 2027-01-14
const TO_DATE = addDays(TODAY, 366); // 2028-01-16 (368 consecutive service dates)
const NOW = new Date("2027-01-15T12:00:00.000Z");

const BASE_TABLES: EngineTable[] = [
  { id: "t1", name: "T1", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 1 },
  { id: "t2", name: "T2", capacity: 6, minCovers: 2, maxCovers: 6, isActive: true, priority: 2 },
  { id: "t3", name: "T3", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 3 },
  { id: "t4", name: "T4", capacity: 8, minCovers: 2, maxCovers: 8, isActive: true, priority: 4 },
];

const BASE_SETTINGS = {
  maxPartySize: 8,
  defaultReservationDuration: 90,
  slotIntervalMinutes: 15,
  pacingRules: [{ maxCoversPerSlot: 20, windowMinutes: 15 }],
};

const SECTION_MEMBERSHIP = new Map<string, readonly string[]>([
  ["sec-patio", ["t3", "t4"]],
  ["sec-main", ["t1", "t2"]],
]);

function makeBookingSnapshots(
  v1Config: AvailabilityConfig,
  v2Config: AvailabilityConfigV2,
  timezone = "America/New_York",
  sectionMembership: ReadonlyMap<string, readonly string[]> = SECTION_MEMBERSHIP
): { oldSnapshot: BookingSnapshot; newSnapshot: BookingSnapshotV2 } {
  const expandedV1: AvailabilityConfig = {
    ...v1Config,
    dateRules: expandSectionRules(v1Config.dateRules, sectionMembership),
  };
  const expandedV2: AvailabilitySnapshotV2["config"] = {
    ...v2Config,
    availabilityBlocks: expandSectionBlocks(v2Config.availabilityBlocks, sectionMembership),
  };
  return {
    oldSnapshot: {
      timezone,
      config: expandedV1,
      tables: BASE_TABLES,
      reservations: [],
      holds: [],
      settings: BASE_SETTINGS,
    },
    newSnapshot: {
      timezone,
      config: expandedV2,
      sectionMembership,
      tables: BASE_TABLES,
      reservations: [],
      holds: [],
      settings: BASE_SETTINGS,
    },
  };
}

const VENUE_SERVICES: VenueService[] = [
  { id: "vs-brunch", name: "Brunch", position: 0 },
  { id: "vs-lunch", name: "Lunch", position: 1 },
  { id: "vs-dinner", name: "Dinner", position: 2 },
];

function mkScheduleService(
  id: string,
  scheduleId: string,
  venueServiceId: string,
  opensAt: number,
  lastSeatingAt: number,
  closesAt: number,
  extra: Partial<ScheduleService> = {}
): ScheduleService {
  return {
    id,
    scheduleId,
    venueServiceId,
    opensAt,
    lastSeatingAt,
    closesAt,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
    weekdays: [],
    dayHours: { version: 1, sets: [] },
    ...extra,
  };
}

describe("config-fold-equality (targeted fixtures across 368 service dates)", () => {
  it("handles precedence ties and overlapping undated/dated ScheduleAssignments", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [
        { id: "sch-reg", name: "Regular", kind: "regular", isRegular: true },
        { id: "sch-tie", name: "TieWinner", kind: "alternate", isRegular: false },
        { id: "sch-summer", name: "Summer", kind: "alternate", isRegular: false },
        { id: "sch-peak", name: "Peak", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [
        mkScheduleService("ss-reg-l", "sch-reg", "vs-lunch", 690, 840, 900),
        mkScheduleService("ss-reg-d", "sch-reg", "vs-dinner", 1020, 1260, 1380),
        mkScheduleService("ss-tie-d", "sch-tie", "vs-dinner", 1050, 1290, 1410),
        mkScheduleService("ss-sum-d", "sch-summer", "vs-dinner", 960, 1320, 1440),
        mkScheduleService("ss-peak-d", "sch-peak", "vs-dinner", 1080, 1350, 1500),
      ],
      assignments: [
        // Tie at precedence 1 on Sunday (0): first listed (sch-tie) wins over sch-reg.
        { id: "as-tie", scheduleId: "sch-tie", weekdays: [0], precedence: 1 },
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 1 },
        // Overlapping dated assignments with different precedences.
        {
          id: "as-summer",
          scheduleId: "sch-summer",
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          startsOn: "2027-06-01",
          endsOn: "2027-08-31",
          precedence: 5,
        },
        {
          id: "as-peak",
          scheduleId: "sch-peak",
          weekdays: [5, 6],
          startsOn: "2027-07-01",
          endsOn: "2027-07-31",
          precedence: 10,
        },
      ],
      dateRules: [],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);
    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1, folded.config);
    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);
  });

  it("folds day-named schedules into the single default WeeklySchedule", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [
        { id: "sch-reg", name: "Regular week", kind: "regular", isRegular: true },
        { id: "sch-wknd", name: "Fri–Sat hours", kind: "alternate", isRegular: false },
        { id: "sch-sun", name: "Sun hours", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [
        mkScheduleService("ss-reg-l", "sch-reg", "vs-lunch", 690, 840, 900),
        mkScheduleService("ss-reg-d", "sch-reg", "vs-dinner", 1020, 1260, 1380),
        mkScheduleService("ss-wknd-d", "sch-wknd", "vs-dinner", 1020, 1320, 1470),
        mkScheduleService("ss-sun-b", "sch-sun", "vs-brunch", 600, 840, 900),
      ],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [1, 2, 3, 4], precedence: 0 },
        { id: "as-wknd", scheduleId: "sch-wknd", weekdays: [5, 6], precedence: 1 },
        { id: "as-sun", scheduleId: "sch-sun", weekdays: [0], precedence: 1 },
      ],
      dateRules: [],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);
    expect(folded.config.weeklySchedules.filter((s) => s.isDefault && !s.archivedAt)).toHaveLength(
      1
    );
    expect(folded.config.dateExceptions).toHaveLength(0);
    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1, folded.config);
    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);
  });

  it("folds weekday-filtered dated assignments by synthesizing a blended WeeklySchedule", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [
        { id: "sch-reg", name: "Regular", kind: "regular", isRegular: true },
        { id: "sch-patio", name: "Summer Fri-Sat", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [
        mkScheduleService("ss-reg-d", "sch-reg", "vs-dinner", 1020, 1260, 1380),
        mkScheduleService("ss-patio-b", "sch-patio", "vs-brunch", 600, 810, 870),
        mkScheduleService("ss-patio-d", "sch-patio", "vs-dinner", 1020, 1350, 1440),
      ],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
        {
          id: "as-patio",
          scheduleId: "sch-patio",
          weekdays: [5, 6],
          startsOn: "2027-06-01",
          endsOn: "2027-08-31",
          precedence: 2,
        },
      ],
      dateRules: [],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);
    expect(folded.reconciliations.some((r) => r.kind === "synthesized_weekday_schedule")).toBe(
      true
    );
    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1, folded.config);
    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);
  });

  it("folds repeating closures with skip + seriesId and one-date series edits into inline excludedDates", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [{ id: "sch-reg", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [
        mkScheduleService("ss-l", "sch-reg", "vs-lunch", 690, 840, 900),
        mkScheduleService("ss-d", "sch-reg", "vs-dinner", 1020, 1260, 1380),
      ],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [
        {
          id: "dr-mon-closed",
          kind: "closure",
          targetKind: "venue",
          startsOn: "2027-02-01",
          endsOn: "2027-04-30",
          repeat: { version: 1, weekdays: [1] },
          guestMessage: "Closed Mondays",
        },
        // Skip Feb 15 (Presidents Day)
        {
          id: "dr-skip-feb15",
          kind: "skip",
          targetKind: "venue",
          startsOn: "2027-02-15",
          endsOn: "2027-02-15",
          seriesId: "dr-mon-closed",
        },
        // One-date edit on Mar 1: only close lunch instead of whole venue
        {
          id: "dr-edit-mar1",
          kind: "closure",
          targetKind: "service",
          venueServiceId: "vs-lunch",
          startsOn: "2027-03-01",
          endsOn: "2027-03-01",
          seriesId: "dr-mon-closed",
          guestMessage: "Lunch closed Mar 1",
        },
      ],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);
    const parentBlock = folded.config.availabilityBlocks.find((b) => b.id === "dr-mon-closed");
    expect(parentBlock).toBeDefined();
    expect(parentBlock?.excludedDates).toEqual(["2027-02-15", "2027-03-01"]);
    expect(folded.config.availabilityBlocks.some((b) => b.id === "dr-edit-mar1")).toBe(true);

    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1, folded.config);
    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);
  });

  it("elevates ADR-032 section closures to targetKind: 'section' and expands live membership via expandSectionBlocks", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [{ id: "sch-reg", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [mkScheduleService("ss-d", "sch-reg", "vs-dinner", 1020, 1260, 1380)],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [
        {
          id: "dr-patio",
          kind: "closure",
          targetKind: "tables",
          sectionId: "sec-patio",
          startsOn: "2027-03-01",
          endsOn: "2027-03-10",
        },
      ],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);
    const sectionBlock = folded.config.availabilityBlocks.find((b) => b.id === "dr-patio");
    expect(sectionBlock?.targetKind).toBe("section");
    expect(folded.config.availabilityBlockTables).toHaveLength(0);

    // Live membership change: add t2 to sec-patio and verify both engines agree.
    const updatedMembership = new Map<string, readonly string[]>([
      ["sec-patio", ["t2", "t3", "t4"]],
    ]);
    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(
      v1,
      folded.config,
      "America/New_York",
      updatedMembership
    );
    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);

    // Verify expandSectionBlocks idempotence.
    const once = expandSectionBlocks(folded.config.availabilityBlocks, updatedMembership);
    const twice = expandSectionBlocks(once, updatedMembership);
    expect(twice).toEqual(once);
  });

  it("preserves #10482 per-service bufferMinutes and per-service pacing", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [{ id: "sch-reg", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [
        mkScheduleService("ss-l", "sch-reg", "vs-lunch", 690, 840, 900, {
          rules: {
            version: 1,
            pacing: { covers: 8, windowMinutes: 30 },
            bufferMinutes: 15,
          },
        }),
        mkScheduleService("ss-d", "sch-reg", "vs-dinner", 1020, 1260, 1380, {
          rules: {
            version: 1,
            pacing: { covers: 12, windowMinutes: 45 },
            bufferMinutes: 30,
          },
        }),
      ],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);

    // Verify reservation buffer enforcement matches between V1 and V2 pipelines!
    const existingStart = serviceDayInstant("2027-02-05", 1020, "America/New_York")!;
    const existingEnd = new Date(existingStart.getTime() + 90 * 60_000); // ends at 1110
    const insideBufferStart = serviceDayInstant("2027-02-05", 1125, "America/New_York")!; // 15m after end, inside 30m buffer
    const afterBufferStart = serviceDayInstant("2027-02-05", 1140, "America/New_York")!; // 30m after end, outside buffer

    const base = makeBookingSnapshots(v1, folded.config);
    const singleTable: EngineTable[] = [BASE_TABLES[0]!];
    const reservations = [
      { id: "r1", tableId: "t1", startTime: existingStart, endTime: existingEnd, partySize: 2 },
    ];

    const oldSnap: BookingSnapshot = { ...base.oldSnapshot, tables: singleTable, reservations };
    const newSnap: BookingSnapshotV2 = { ...base.newSnapshot, tables: singleTable, reservations };

    const v1Inside = runPipeline(
      oldSnap,
      { start: insideBufferStart, partySize: 2, channel: "online" },
      NOW
    );
    const v2Inside = runPipelineV2(
      newSnap,
      { start: insideBufferStart, partySize: 2, channel: "online" },
      NOW
    );
    expect(v1Inside.code).toBe("no_table");
    expect(v2Inside.code).toBe("no_table");

    const v1After = runPipeline(
      oldSnap,
      { start: afterBufferStart, partySize: 2, channel: "online" },
      NOW
    );
    const v2After = runPipelineV2(
      newSnap,
      { start: afterBufferStart, partySize: 2, channel: "online" },
      NOW
    );
    expect(v1After.outcome).toBe("available");
    expect(v2After.outcome).toBe("available");

    assertResolvedDayEquality(base.oldSnapshot, base.newSnapshot, FROM_DATE, TO_DATE, NOW);
  });

  it("folds all five Tonight controls (pause_online, stop_window, block_tables, pacing, close_early) with Gate 5 -> Gate 6 parity", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [{ id: "sch-reg", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [
        mkScheduleService("ss-l", "sch-reg", "vs-lunch", 690, 840, 900),
        mkScheduleService("ss-d", "sch-reg", "vs-dinner", 1020, 1260, 1380),
      ],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [
        {
          id: "dr-tonight-pause",
          kind: "tonight",
          targetKind: "booking",
          bookingTypes: ["online"],
          startsOn: TODAY,
          endsOn: TODAY,
          payload: { version: 1, stop: { from: 0, to: 2880 } },
          expiresAt: "2027-01-16T05:00:00.000Z",
        },
        {
          id: "dr-tonight-stop",
          kind: "tonight",
          targetKind: "venue",
          startsOn: TODAY,
          endsOn: TODAY,
          payload: { version: 1, stop: { from: 750, to: 810 } },
          expiresAt: "2027-01-16T05:00:00.000Z",
        },
        {
          id: "dr-tonight-tables",
          kind: "tonight",
          targetKind: "tables",
          tableIds: ["t1"],
          startsOn: TODAY,
          endsOn: TODAY,
          payload: { version: 1, stop: { from: 0, to: 2880 } },
          expiresAt: "2027-01-16T05:00:00.000Z",
        },
        {
          id: "dr-tonight-pacing",
          kind: "tonight",
          targetKind: "venue",
          startsOn: TODAY,
          endsOn: TODAY,
          payload: { version: 1, pacing: { covers: 6 } },
          expiresAt: "2027-01-16T05:00:00.000Z",
        },
        {
          id: "dr-tonight-close-early",
          kind: "tonight",
          targetKind: "service",
          venueServiceId: "vs-dinner",
          startsOn: TODAY,
          endsOn: TODAY,
          payload: { version: 1, closeAt: 1200 },
          expiresAt: "2027-01-16T05:00:00.000Z",
        },
      ],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);

    // Pacing lives on a single-date metadata-only different_hours DateException.
    const pacingExc = folded.config.dateExceptions.find((e) => e.id === "dr-tonight-pacing");
    expect(pacingExc).toMatchObject({
      kind: "different_hours",
      startsOn: TODAY,
      endsOn: TODAY,
      services: null,
      pacingCap: 6,
      source: "tonight",
    });

    // Pause online stores window: null on channel block.
    const pauseBlock = folded.config.availabilityBlocks.find((b) => b.id === "dr-tonight-pause");
    expect(pauseBlock).toMatchObject({
      targetKind: "channel",
      channels: ["online"],
      window: null,
      source: "tonight",
    });

    // Close early stores [1200, 2880] on service block.
    const closeEarlyBlock = folded.config.availabilityBlocks.find(
      (b) => b.id === "dr-tonight-close-early"
    );
    expect(closeEarlyBlock).toMatchObject({
      targetKind: "service",
      venueServiceId: "vs-dinner",
      window: { version: 1, from: 1200, to: 2880 },
      source: "tonight",
    });

    // Direct check of Gate 5 (outside_service) -> Gate 6 (blocked) normalization at 1200 (8:00 PM) on phone.
    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1, folded.config);
    const atCloseStart = serviceDayInstant(TODAY, 1200, "America/New_York")!;
    const v1AtClose = runPipeline(
      oldSnapshot,
      { start: atCloseStart, partySize: 2, channel: "phone" },
      NOW
    );
    const v2AtClose = runPipelineV2(
      newSnapshot,
      { start: atCloseStart, partySize: 2, channel: "phone" },
      NOW
    );
    expect(v1AtClose.outcome).toBe("unavailable");
    expect(v1AtClose.code).toBe("outside_service");
    expect(v1AtClose.stoppedAt).toBe(5);
    expect(v2AtClose.outcome).toBe("unavailable");
    expect(v2AtClose.code).toBe("blocked");
    expect(v2AtClose.stoppedAt).toBe(6);

    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);
  });

  it("inherits baseline hours and #10481 bookingOpensAt on services: null different_hours DateException", () => {
    const config: AvailabilityConfigV2 = {
      venueServices: VENUE_SERVICES,
      weeklySchedules: [
        { id: "ws-def", name: "Regular", isDefault: true },
        { id: "ws-sum", name: "Summer", isDefault: false },
      ],
      weeklyScheduleServices: [
        {
          id: "wss-1",
          weeklyScheduleId: "ws-def",
          venueServiceId: "vs-dinner",
          weekday: 5,
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1380,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
        {
          id: "wss-2",
          weeklyScheduleId: "ws-sum",
          venueServiceId: "vs-dinner",
          weekday: 5,
          opensAt: 960,
          lastSeatingAt: 1320,
          closesAt: 1440,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      ],
      dateExceptions: [
        {
          id: "de-sum",
          kind: "use_schedule",
          startsOn: "2027-06-01",
          endsOn: "2027-08-31",
          scheduleId: "ws-sum",
          source: "manual",
        },
        {
          id: "de-meta",
          kind: "different_hours",
          startsOn: "2027-07-02", // Friday
          endsOn: "2027-07-02",
          services: null,
          pacingCap: 10,
          bookingOpensAt: "2027-06-02T14:00:00.000Z",
          source: "tonight",
        },
      ],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    };

    expect(validateConfigV2(config)).toEqual([]);
    const resolved = resolveDayV2({ timezone: "America/New_York", config }, "2027-07-02");
    expect(resolved.services).toHaveLength(1);
    expect(resolved.services[0]).toMatchObject({
      venueServiceId: "vs-dinner",
      opensAt: 960,
      closesAt: 1440,
    });
    expect(resolved.pacingCovers).toBe(10);
    expect(resolved.bookingOpensAt).toBe("2027-06-02T14:00:00.000Z");
  });

  it("preserves soft-deleted DateRules referenced by ClosureOutcomes with deletedAt and original ID intact", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [{ id: "sch-reg", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [mkScheduleService("ss-d", "sch-reg", "vs-dinner", 1020, 1260, 1380)],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [
        // Live closure on the exact same date as the soft-deleted one — must not conflict!
        {
          id: "dr-live-jul4",
          kind: "closure",
          targetKind: "venue",
          startsOn: "2027-07-04",
          endsOn: "2027-07-04",
          guestMessage: "Independence Day",
        },
      ],
    };

    const softDeleted: SoftDeletedV1DateRule[] = [
      {
        id: "dr-deleted-closed",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2027-07-04",
        endsOn: "2027-07-04",
        guestMessage: "Old cancelled event",
        deletedAt: "2027-01-10T10:00:00.000Z",
      },
      {
        id: "dr-deleted-table-block",
        kind: "closure",
        targetKind: "tables",
        tableIds: ["t1", "t2"],
        startsOn: "2027-02-14",
        endsOn: "2027-02-14",
        guestMessage: "VIP booth removed",
        deletedAt: "2027-01-12T15:00:00.000Z",
      },
    ];

    const folded = foldV1ToV2(v1, { today: TODAY, softDeletedDateRules: softDeleted });
    expect(validateConfigV2(folded.config)).toEqual([]);

    const delExc = folded.config.dateExceptions.find((e) => e.id === "dr-deleted-closed");
    expect(delExc).toMatchObject({
      id: "dr-deleted-closed",
      kind: "closed",
      deletedAt: "2027-01-10T10:00:00.000Z",
      guestMessage: "Old cancelled event",
    });

    const delBlk = folded.config.availabilityBlocks.find((b) => b.id === "dr-deleted-table-block");
    expect(delBlk).toMatchObject({
      id: "dr-deleted-table-block",
      targetKind: "table",
      deletedAt: "2027-01-12T15:00:00.000Z",
      guestMessage: "VIP booth removed",
    });
    expect(
      folded.config.availabilityBlockTables.filter((t) => t.blockId === "dr-deleted-table-block")
    ).toHaveLength(2);

    // Live day resolution on 2027-02-14 ignores the soft-deleted table block.
    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1, folded.config);
    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);
    expect(resolveDayV2(newSnapshot, "2027-02-14").closures).toEqual([]);
  });

  it("projects Venue.operatingHours from default WeeklySchedule + open-ended use_schedule", () => {
    const v2: AvailabilityConfigV2 = {
      venueServices: VENUE_SERVICES,
      weeklySchedules: [
        { id: "ws-def", name: "Default", isDefault: true },
        { id: "ws-future", name: "Future Regular", isDefault: false },
      ],
      weeklyScheduleServices: [
        {
          id: "wss-mon",
          weeklyScheduleId: "ws-def",
          venueServiceId: "vs-lunch",
          weekday: 1,
          opensAt: 690,
          lastSeatingAt: 840,
          closesAt: 900,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
        {
          id: "wss-fri",
          weeklyScheduleId: "ws-def",
          venueServiceId: "vs-dinner",
          weekday: 5,
          opensAt: 1020,
          lastSeatingAt: 1320,
          closesAt: 1470, // 00:30 next day
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
        {
          id: "wss-fut-mon",
          weeklyScheduleId: "ws-future",
          venueServiceId: "vs-dinner",
          weekday: 1,
          opensAt: 960,
          lastSeatingAt: 1200,
          closesAt: 1320,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      ],
      dateExceptions: [
        {
          id: "de-open",
          kind: "use_schedule",
          startsOn: "2027-06-01",
          endsOn: null,
          scheduleId: "ws-future",
          source: "manual",
        },
      ],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    };

    // Before the future regular-hours switch: projects default WeeklySchedule.
    const before = projectLegacyOperatingHoursV2(v2, "2027-05-01");
    expect(before.monday).toEqual({ open: "11:30", close: "15:00" });
    expect(before.tuesday).toEqual({ open: "00:00", close: "00:00", closed: true });
    expect(before.friday).toEqual({ open: "17:00", close: "00:30" });

    // On/after the open-ended use_schedule start date: projects ws-future.
    const after = projectLegacyOperatingHoursV2(v2, "2027-06-01");
    expect(after.monday).toEqual({ open: "16:00", close: "22:00" });
    expect(after.friday).toEqual({ open: "00:00", close: "00:00", closed: true });

    // When default schedule has no rows (e.g. #9875 dated regular handover), falls back to open-ended use_schedule.
    const emptyDefault: AvailabilityConfigV2 = {
      ...v2,
      weeklyScheduleServices: v2.weeklyScheduleServices.filter(
        (s) => s.weeklyScheduleId === "ws-future"
      ),
    };
    expect(projectLegacyOperatingHoursV2(emptyDefault).monday).toEqual({
      open: "16:00",
      close: "22:00",
    });
  });

  it("handles crossing special_hours, competing whole-day venue closures, and overlapping same-target blocks", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [{ id: "sch-reg", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [
        mkScheduleService("ss-l", "sch-reg", "vs-lunch", 690, 840, 900),
        mkScheduleService("ss-d", "sch-reg", "vs-dinner", 1020, 1260, 1380),
      ],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [
        // Crossing special_hours ranges
        {
          id: "dr-sp-1",
          kind: "special_hours",
          targetKind: "venue",
          startsOn: "2027-04-01",
          endsOn: "2027-04-10",
          guestMessage: "Spring menu",
          payload: {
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
        },
        {
          id: "dr-sp-2",
          kind: "special_hours",
          targetKind: "venue",
          startsOn: "2027-04-05",
          endsOn: "2027-04-15",
          guestMessage: "Late spring menu",
          payload: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-dinner",
                opensAt: 1020,
                lastSeatingAt: 1290,
                closesAt: 1410,
                seating: { version: 1, interval: 15 },
                bookingTypes: ["online"],
              },
            ],
          },
        },
        // Overlapping same-target channel blocks (one repeating, one bounded, partially overlapping channels)
        {
          id: "dr-ch-1",
          kind: "closure",
          targetKind: "booking",
          bookingTypes: ["online", "phone"],
          startsOn: "2027-05-01",
          endsOn: "2027-05-20",
          window: { version: 1, from: 600, to: 900 },
        },
        {
          id: "dr-ch-2",
          kind: "closure",
          targetKind: "booking",
          bookingTypes: ["online"],
          startsOn: "2027-05-10",
          endsOn: null,
          repeat: { version: 1, weekdays: [1, 3, 5] },
          window: { version: 1, from: 800, to: 1100 },
        },
        // Overlapping table blocks sharing t2
        {
          id: "dr-tbl-1",
          kind: "closure",
          targetKind: "tables",
          tableIds: ["t1", "t2"],
          startsOn: "2027-06-01",
          endsOn: "2027-06-10",
          window: { version: 1, from: 1000, to: 1200 },
        },
        {
          id: "dr-tbl-2",
          kind: "closure",
          targetKind: "tables",
          tableIds: ["t2", "t3"],
          startsOn: "2027-06-05",
          endsOn: "2027-06-15",
          window: { version: 1, from: 1100, to: 1300 },
        },
      ],
    };

    const folded = foldV1ToV2(v1, { today: TODAY });
    expect(validateConfigV2(folded.config)).toEqual([]);
    const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1, folded.config);
    assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW);
  });
});

// ── Fast-Check Property Suite (>=1,000 generated V1 configs across 368 days) ──

const WEEKDAY_INDEXES = [0, 1, 2, 3, 4, 5, 6];
const SERVICE_IDS = ["vs-brunch", "vs-lunch", "vs-dinner"] as const;

const serviceHoursArb = fc
  .record({
    opensAt: fc.integer({ min: 6, max: 20 }).map((h) => h * 60),
    length: fc.integer({ min: 2, max: 6 }).map((h) => h * 60),
    lastOffset: fc.constantFrom(0, 30, 60),
    interval: fc.constantFrom(15, 30, 60),
    isFixed: fc.boolean(),
    bookingTypes: fc.subarray(["online", "phone"] as const),
  })
  .map((s) => {
    const closesAt = s.opensAt + s.length;
    const lastSeatingAt = Math.max(s.opensAt, closesAt - s.lastOffset);
    return {
      opensAt: s.opensAt,
      lastSeatingAt,
      closesAt,
      seating: s.isFixed
        ? {
            version: 1 as const,
            fixed: [s.opensAt, Math.min(lastSeatingAt, s.opensAt + 60)],
          }
        : { version: 1 as const, interval: s.interval },
      bookingTypes: [...s.bookingTypes],
    };
  });

const scheduleServicesForArb = (scheduleId: string) =>
  fc
    .array(
      fc.record({
        gap: fc.integer({ min: 0, max: 6 }).map((h) => h * 60),
        length: fc.integer({ min: 2, max: 5 }).map((h) => h * 60),
        lastOffset: fc.constantFrom(0, 30, 60),
        interval: fc.constantFrom(15, 30),
        bookingTypes: fc.subarray(["online", "phone"] as const),
        weekdays: fc.oneof(
          { weight: 3, arbitrary: fc.constant<number[]>([]) },
          { weight: 1, arbitrary: fc.subarray(WEEKDAY_INDEXES, { minLength: 1 }) }
        ),
        hasSet: fc.boolean(),
        setDays: fc.subarray(WEEKDAY_INDEXES, { minLength: 1, maxLength: 3 }),
        pacingCovers: fc.option(fc.integer({ min: 2, max: 12 }), { nil: undefined }),
        bufferMinutes: fc.option(fc.constantFrom(0, 15, 30), { nil: undefined }),
      }),
      { minLength: 1, maxLength: 3 }
    )
    .map((specs) =>
      specs.reduce<ScheduleService[]>((acc, spec, idx) => {
        const prevClose = acc.at(-1)?.closesAt ?? 540;
        const opensAt = prevClose + spec.gap;
        if (opensAt > 1380) return acc;
        const closesAt = opensAt + spec.length;
        const lastSeatingAt = Math.max(opensAt, closesAt - spec.lastOffset);
        const venueServiceId = SERVICE_IDS[idx]!;
        const setDays = spec.hasSet ? spec.setDays.filter((d) => !spec.weekdays.includes(d)) : [];
        const rules =
          spec.pacingCovers !== undefined || spec.bufferMinutes !== undefined
            ? {
                version: 1 as const,
                ...(spec.pacingCovers !== undefined
                  ? { pacing: { covers: spec.pacingCovers, windowMinutes: 30 } }
                  : {}),
                ...(spec.bufferMinutes !== undefined ? { bufferMinutes: spec.bufferMinutes } : {}),
              }
            : undefined;
        return [
          ...acc,
          {
            id: `ss-${scheduleId}-${idx}`,
            scheduleId,
            venueServiceId,
            opensAt,
            lastSeatingAt,
            closesAt,
            seating: { version: 1, interval: spec.interval },
            bookingTypes: [...spec.bookingTypes],
            weekdays: spec.weekdays,
            dayHours: {
              version: 1,
              sets:
                setDays.length > 0 && closesAt - 30 > opensAt
                  ? [
                      {
                        weekdays: setDays,
                        opensAt,
                        lastSeatingAt: Math.min(lastSeatingAt, closesAt - 30),
                        closesAt: closesAt - 30,
                        seating: { version: 1, interval: spec.interval },
                        bookingTypes: [...spec.bookingTypes],
                      },
                    ]
                  : [],
            },
            ...(rules ? { rules } : {}),
          },
        ];
      }, [])
    );

/** Dates distributed across [today - 1, today + 366] so ranges, repeats and overlaps collide often. */
const dateOffsetArb = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: -1, max: 30 }) },
  { weight: 2, arbitrary: fc.integer({ min: 31, max: 180 }) },
  { weight: 1, arbitrary: fc.integer({ min: 181, max: 366 }) }
);

const v1ConfigArb: fc.Arbitrary<AvailabilityConfig> = fc
  .record({
    regServices: scheduleServicesForArb("sch-reg"),
    altServices: scheduleServicesForArb("sch-alt"),
    alt2Services: scheduleServicesForArb("sch-alt2"),
    regWeekdays: fc.subarray(WEEKDAY_INDEXES, { minLength: 1 }),
    altUndatedDays: fc.subarray(WEEKDAY_INDEXES, { minLength: 0, maxLength: 3 }),
    altUndatedPrec: fc.constantFrom(0, 1, 2),
    datedAssignments: fc.array(
      fc.record({
        scheduleId: fc.constantFrom("sch-alt", "sch-alt2"),
        weekdays: fc.subarray(WEEKDAY_INDEXES, { minLength: 1 }),
        startOffset: dateOffsetArb,
        span: fc.option(fc.integer({ min: 0, max: 60 }), { nil: null }),
        precedence: fc.integer({ min: 0, max: 5 }),
      }),
      { maxLength: 3 }
    ),
    ruleSpecs: fc.array(
      fc.oneof(
        // 1. Whole-day or windowed venue closure (possibly repeating or open-ended)
        fc.record({
          tag: fc.constant("venue_closure" as const),
          startOffset: dateOffsetArb,
          span: fc.option(fc.integer({ min: 0, max: 30 }), { nil: null }),
          repeat: fc.option(fc.subarray(WEEKDAY_INDEXES, { minLength: 1, maxLength: 3 }), {
            nil: null,
          }),
          window: fc.option(
            fc
              .record({
                from: fc.integer({ min: 8, max: 20 }).map((h) => h * 60),
                len: fc.integer({ min: 1, max: 4 }).map((h) => h * 60),
              })
              .map((w) => ({ version: 1 as const, from: w.from, to: w.from + w.len })),
            { nil: null }
          ),
          guestMessage: fc.option(fc.constantFrom("Private event", "Closed for holiday"), {
            nil: null,
          }),
        }),
        // 2. Service closure
        fc.record({
          tag: fc.constant("service_closure" as const),
          venueServiceId: fc.constantFrom(...SERVICE_IDS),
          startOffset: dateOffsetArb,
          span: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
          window: fc.option(
            fc
              .record({
                from: fc.integer({ min: 10, max: 20 }).map((h) => h * 60),
                len: fc.integer({ min: 1, max: 3 }).map((h) => h * 60),
              })
              .map((w) => ({ version: 1 as const, from: w.from, to: w.from + w.len })),
            { nil: null }
          ),
        }),
        // 3. Channel closure / pause
        fc.record({
          tag: fc.constant("booking_closure" as const),
          bookingTypes: fc.subarray(["online", "phone", "waitlist"] as const, { minLength: 1 }),
          startOffset: dateOffsetArb,
          span: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
          isPause: fc.boolean(),
          window: fc.option(
            fc
              .record({
                from: fc.integer({ min: 10, max: 20 }).map((h) => h * 60),
                len: fc.integer({ min: 1, max: 3 }).map((h) => h * 60),
              })
              .map((w) => ({ version: 1 as const, from: w.from, to: w.from + w.len })),
            { nil: null }
          ),
        }),
        // 4. Table or section closure (ADR-032)
        fc.record({
          tag: fc.constant("table_closure" as const),
          sectionId: fc.option(fc.constantFrom("sec-patio", "sec-main"), { nil: null }),
          tableIds: fc.subarray(["t1", "t2", "t3", "t4"], { minLength: 1, maxLength: 3 }),
          startOffset: dateOffsetArb,
          span: fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }),
          window: fc.option(
            fc
              .record({
                from: fc.integer({ min: 10, max: 20 }).map((h) => h * 60),
                len: fc.integer({ min: 1, max: 3 }).map((h) => h * 60),
              })
              .map((w) => ({ version: 1 as const, from: w.from, to: w.from + w.len })),
            { nil: null }
          ),
        }),
        // 5. Special hours
        fc.record({
          tag: fc.constant("special_hours" as const),
          startOffset: dateOffsetArb,
          span: fc.integer({ min: 0, max: 14 }),
          serviceHours: serviceHoursArb,
          guestMessage: fc.option(fc.constantFrom("Special menu", "Holiday hours"), { nil: null }),
        }),
        // 6. use_schedule DateRule
        fc.record({
          tag: fc.constant("use_schedule" as const),
          scheduleId: fc.constantFrom("sch-alt", "sch-alt2"),
          startOffset: dateOffsetArb,
          span: fc.option(fc.integer({ min: 0, max: 25 }), { nil: null }),
        }),
        // 7. Tonight rules on TODAY
        fc.record({
          tag: fc.constant("tonight" as const),
          mode: fc.constantFrom(
            "pause_online",
            "stop_window",
            "block_tables",
            "pacing",
            "close_early"
          ),
          covers: fc.integer({ min: 2, max: 12 }),
          closeAt: fc.constantFrom(780, 1140, 1200, 1260),
          stopFrom: fc.constantFrom(720, 1080, 1140),
        })
      ),
      { maxLength: 6 }
    ),
    skipFirstRepeating: fc.boolean(),
  })
  .map((spec) => {
    const schedules: Schedule[] = [
      { id: "sch-reg", name: "Regular", kind: "regular", isRegular: true },
      { id: "sch-alt", name: "Alternate", kind: "alternate", isRegular: false },
      { id: "sch-alt2", name: "Holiday", kind: "holiday", isRegular: false },
    ];
    const assignments: ScheduleAssignment[] = [
      { id: "as-reg", scheduleId: "sch-reg", weekdays: spec.regWeekdays, precedence: 1 },
      ...(spec.altUndatedDays.length > 0
        ? [
            {
              id: "as-alt-undated",
              scheduleId: "sch-alt",
              weekdays: spec.altUndatedDays,
              precedence: spec.altUndatedPrec,
            },
          ]
        : []),
      ...spec.datedAssignments.map((da, idx): ScheduleAssignment => {
        const startsOn = addDays(TODAY, da.startOffset);
        const endsOn = da.span === null ? null : addDays(startsOn, da.span);
        return {
          id: `as-dated-${idx}`,
          scheduleId: da.scheduleId,
          weekdays: da.weekdays,
          startsOn,
          endsOn,
          precedence: da.precedence,
        };
      }),
    ];

    const dateRules: DateRule[] = [];
    let repeatingId: string | null = null;
    let repeatingStart: string | null = null;

    for (let i = 0; i < spec.ruleSpecs.length; i++) {
      const rs = spec.ruleSpecs[i]!;
      const id = `dr-${i}`;
      if (rs.tag === "venue_closure") {
        const startsOn = addDays(TODAY, rs.startOffset);
        const endsOn = rs.span === null ? null : addDays(startsOn, rs.span);
        if (rs.repeat && repeatingId === null) {
          repeatingId = id;
          repeatingStart = startsOn;
        }
        dateRules.push({
          id,
          kind: "closure",
          targetKind: "venue",
          startsOn,
          endsOn,
          ...(rs.repeat ? { repeat: { version: 1, weekdays: rs.repeat } } : {}),
          ...(rs.window ? { window: rs.window } : {}),
          ...(rs.guestMessage ? { guestMessage: rs.guestMessage } : {}),
        });
      } else if (rs.tag === "service_closure") {
        const startsOn = addDays(TODAY, rs.startOffset);
        const endsOn = rs.span === null ? null : addDays(startsOn, rs.span);
        dateRules.push({
          id,
          kind: "closure",
          targetKind: "service",
          venueServiceId: rs.venueServiceId,
          startsOn,
          endsOn,
          ...(rs.window ? { window: rs.window } : {}),
        });
      } else if (rs.tag === "booking_closure") {
        const startsOn = addDays(TODAY, rs.startOffset);
        const endsOn = rs.span === null ? null : addDays(startsOn, rs.span);
        dateRules.push({
          id,
          kind: "closure",
          targetKind: "booking",
          bookingTypes: [...rs.bookingTypes],
          startsOn,
          endsOn,
          ...(rs.isPause ? { origin: "pause" as const } : {}),
          ...(rs.window ? { window: rs.window } : {}),
        });
      } else if (rs.tag === "table_closure") {
        const startsOn = addDays(TODAY, rs.startOffset);
        const endsOn = rs.span === null ? null : addDays(startsOn, rs.span);
        dateRules.push({
          id,
          kind: "closure",
          targetKind: "tables",
          ...(rs.sectionId ? { sectionId: rs.sectionId } : { tableIds: [...rs.tableIds] }),
          startsOn,
          endsOn,
          ...(rs.window ? { window: rs.window } : {}),
        });
      } else if (rs.tag === "special_hours") {
        const startsOn = addDays(TODAY, rs.startOffset);
        const endsOn = addDays(startsOn, rs.span);
        dateRules.push({
          id,
          kind: "special_hours",
          targetKind: "venue",
          startsOn,
          endsOn,
          ...(rs.guestMessage ? { guestMessage: rs.guestMessage } : {}),
          payload: {
            version: 1,
            services: [{ venueServiceId: "vs-dinner", ...rs.serviceHours }],
          },
        });
      } else if (rs.tag === "use_schedule") {
        const startsOn = addDays(TODAY, rs.startOffset);
        const endsOn = rs.span === null ? null : addDays(startsOn, rs.span);
        dateRules.push({
          id,
          kind: "use_schedule",
          targetKind: "venue",
          useScheduleId: rs.scheduleId,
          startsOn,
          endsOn,
        });
      } else {
        if (rs.mode === "pause_online") {
          dateRules.push({
            id,
            kind: "tonight",
            targetKind: "booking",
            bookingTypes: ["online"],
            startsOn: TODAY,
            endsOn: TODAY,
            payload: { version: 1, stop: { from: 0, to: 2880 } },
            expiresAt: "2027-01-16T05:00:00.000Z",
          });
        } else if (rs.mode === "stop_window") {
          dateRules.push({
            id,
            kind: "tonight",
            targetKind: "venue",
            startsOn: TODAY,
            endsOn: TODAY,
            payload: { version: 1, stop: { from: rs.stopFrom, to: rs.stopFrom + 60 } },
            expiresAt: "2027-01-16T05:00:00.000Z",
          });
        } else if (rs.mode === "block_tables") {
          dateRules.push({
            id,
            kind: "tonight",
            targetKind: "tables",
            tableIds: ["t1"],
            startsOn: TODAY,
            endsOn: TODAY,
            payload: { version: 1, stop: { from: 0, to: 2880 } },
            expiresAt: "2027-01-16T05:00:00.000Z",
          });
        } else if (rs.mode === "pacing") {
          dateRules.push({
            id,
            kind: "tonight",
            targetKind: "venue",
            startsOn: TODAY,
            endsOn: TODAY,
            payload: { version: 1, pacing: { covers: rs.covers } },
            expiresAt: "2027-01-16T05:00:00.000Z",
          });
        } else {
          dateRules.push({
            id,
            kind: "tonight",
            targetKind: "venue",
            startsOn: TODAY,
            endsOn: TODAY,
            payload: { version: 1, closeAt: rs.closeAt },
            expiresAt: "2027-01-16T05:00:00.000Z",
          });
        }
      }
    }

    if (spec.skipFirstRepeating && repeatingId !== null && repeatingStart !== null) {
      dateRules.push({
        id: "dr-skip-0",
        kind: "skip",
        targetKind: "venue",
        startsOn: repeatingStart,
        endsOn: repeatingStart,
        seriesId: repeatingId,
      });
    }

    return {
      schedules,
      venueServices: VENUE_SERVICES,
      scheduleServices: [...spec.regServices, ...spec.altServices, ...spec.alt2Services],
      assignments,
      dateRules,
    };
  });

const PROPERTY_SUITE_TIMEOUT_MS = 120_000;

describe("config-fold-equality (fast-check property suite: 1,000 V1 configs × 368 days)", () => {
  it(
    "folds 1,000 generated V1 configs into valid V2 configs with 368-day resolved-day and pipeline parity",
    () => {
      fc.assert(
        fc.property(v1ConfigArb, (v1Config) => {
          const folded = foldV1ToV2(v1Config, { today: TODAY });
          const issues = validateConfigV2(folded.config);
          expect(issues).toEqual([]);

          const { oldSnapshot, newSnapshot } = makeBookingSnapshots(v1Config, folded.config);
          assertResolvedDayEquality(oldSnapshot, newSnapshot, FROM_DATE, TO_DATE, NOW, {
            pipelineSampleMode: "interesting-dates",
          });
        }),
        { numRuns: 1000, seed: 20270115 }
      );
    },
    PROPERTY_SUITE_TIMEOUT_MS
  );

  it("sanity check: resolveDay works identically on simple snapshot without BookingSnapshot", () => {
    const v1: AvailabilityConfig = {
      venueServices: VENUE_SERVICES,
      schedules: [{ id: "sch-reg", name: "Regular", kind: "regular", isRegular: true }],
      scheduleServices: [mkScheduleService("ss-d", "sch-reg", "vs-dinner", 1020, 1260, 1380)],
      assignments: [
        { id: "as-reg", scheduleId: "sch-reg", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [],
    };
    const folded = foldV1ToV2(v1, { today: TODAY });
    const oldSnap: AvailabilitySnapshot = { timezone: "UTC", config: v1 };
    const newSnap: AvailabilitySnapshotV2 = { timezone: "UTC", config: folded.config };
    expect(resolveDay(oldSnap, TODAY).services.length).toBe(1);
    assertResolvedDayEquality(oldSnap, newSnap, FROM_DATE, TO_DATE, NOW);
  });
});
