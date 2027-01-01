import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2, DateException } from "@mbe/types";
import {
  applyChangesV2,
  blockedTableIdsAtV2,
  conflictBufferAtV2,
  currentServiceDateV2,
  diffDays,
  expandSectionBlocks,
  freeCombinationsV2,
  lastServiceDateV2,
  listSlotsV2,
  projectLegacyOperatingHoursV2,
  rebookOffers,
  resolveDaySummaryV2,
  resolveDayV2,
  runPipelineV2,
  stillClosedAfterReopenV2,
  traceDayV2,
  validateConfigV2,
  type BookingSnapshotV2,
  type EngineTable,
  type EngineTableCombination,
} from "./index.js";

function makeConfig(overrides: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 {
  return {
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [{ id: "ws-default", name: "Regular", isDefault: true }],
    weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `wss-${weekday}`,
      weeklyScheduleId: "ws-default",
      venueServiceId: "vs-dinner",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1380,
      seating: { version: 1 as const, interval: 30 },
      bookingTypes: ["online", "phone"],
    })),
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

function makeSnapshot(
  config: AvailabilityConfigV2 = makeConfig(),
  overrides: Partial<BookingSnapshotV2> = {}
): BookingSnapshotV2 {
  return {
    timezone: "UTC",
    config,
    tables: [
      {
        id: "t-2",
        name: "T2",
        capacity: 2,
        minCovers: 1,
        maxCovers: 2,
        isActive: true,
        priority: 1,
        sectionId: "sec-main",
      },
      {
        id: "t-4",
        name: "T4",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 2,
        sectionId: "sec-bar",
      },
    ],
    reservations: [],
    holds: [],
    settings: { maxPartySize: 6, pacingRules: [{ maxCoversPerSlot: 20, timeWindowMinutes: 30 }] },
    ...overrides,
  };
}

describe("V2 availability engine (ADR-041)", () => {
  const now = new Date("2026-12-10T12:00:00Z");

  it("validates laminar date exceptions and rejects identical/partial overlaps", () => {
    const base = makeConfig({
      dateExceptions: [
        {
          id: "ex-range",
          kind: "closed",
          startsOn: "2026-12-20",
          endsOn: "2026-12-25",
          source: "manual",
        },
        {
          id: "ex-nested",
          kind: "different_hours",
          startsOn: "2026-12-22",
          endsOn: "2026-12-22",
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-dinner",
                opensAt: 1080,
                lastSeatingAt: 1200,
                closesAt: 1320,
                seating: { version: 1, interval: 30 },
                bookingTypes: ["online", "phone"],
              },
            ],
          },
          source: "manual",
        },
      ],
    });
    expect(validateConfigV2(base)).toEqual([]);

    const identical = makeConfig({
      dateExceptions: [
        {
          id: "ex-1",
          kind: "closed",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          source: "manual",
        },
        {
          id: "ex-2",
          kind: "closed",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          source: "manual",
        },
      ],
    });
    expect(validateConfigV2(identical).some((i) => i.code === "exception_conflict")).toBe(true);
  });

  it("resolves narrowest laminar exception and metadata-only pacingCap inheritance", () => {
    const cfg = makeConfig({
      dateExceptions: [
        {
          id: "ex-outer",
          kind: "closed",
          startsOn: "2026-12-20",
          endsOn: "2026-12-25",
          source: "manual",
        },
        {
          id: "ex-inner",
          kind: "different_hours",
          startsOn: "2026-12-22",
          endsOn: "2026-12-22",
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-dinner",
                opensAt: 1080,
                lastSeatingAt: 1200,
                closesAt: 1320,
                seating: { version: 1, interval: 30 },
                bookingTypes: ["online", "phone"],
              },
            ],
          },
          pacingCap: 8,
          source: "tonight",
        },
      ],
    });
    const snap = makeSnapshot(cfg);
    expect(resolveDaySummaryV2(snap, "2026-12-21").services).toEqual([]);
    const inner = resolveDayV2(snap, "2026-12-22");
    expect(inner.services).toHaveLength(1);
    expect(inner.pacingCovers).toBe(8);
    expect(inner.explanation.length).toBeGreaterThan(0);
  });

  it("keeps a wholly closed service's hours on its closure (#14524)", () => {
    const cfg = makeConfig({
      availabilityBlocks: [
        {
          id: "blk-dinner",
          targetKind: "service",
          venueServiceId: "vs-dinner",
          startsOn: "2026-12-15",
          endsOn: "2026-12-15",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    const day = resolveDaySummaryV2(makeSnapshot(cfg), "2026-12-15");
    expect(day.services).toEqual([]);
    expect(day.closures).toEqual([
      {
        ruleId: "blk-dinner",
        targetKind: "service",
        venueServiceId: "vs-dinner",
        from: 1020,
        to: 1380,
      },
    ]);
  });

  it("expands section blocks and excludes their tables in Gate 8", () => {
    const cfg = makeConfig({
      availabilityBlocks: [
        {
          id: "blk-bar",
          targetKind: "section",
          sectionId: "sec-bar",
          startsOn: "2026-12-15",
          endsOn: "2026-12-15",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    const membership = new Map([["sec-bar", ["t-4"]]]);
    const expanded = {
      ...cfg,
      availabilityBlocks: expandSectionBlocks(cfg.availabilityBlocks, membership),
    };
    const snap = makeSnapshot(expanded);
    const blocked = blockedTableIdsAtV2(snap, new Date("2026-12-15T18:00:00Z"));
    expect([...blocked]).toEqual(["t-4"]);
    const refused = runPipelineV2(
      snap,
      { start: new Date("2026-12-15T18:00:00Z"), partySize: 4, channel: "online" },
      now
    );
    expect(refused.outcome).toBe("unavailable");
  });

  it("lists slots, traces days, diffs days, computes rebook offers and projects legacy hours", () => {
    const snap = makeSnapshot();
    const slots = listSlotsV2(snap, "2026-12-15", 2, "online", now);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.some((s) => s.available)).toBe(true);

    const trace = traceDayV2(snap, "2026-12-15", { partySize: 2, now });
    expect(trace.times.length).toBe(slots.length);

    const closedCfg = makeConfig({
      dateExceptions: [
        {
          id: "ex-1",
          kind: "closed",
          startsOn: "2026-12-15",
          endsOn: "2026-12-15",
          source: "manual",
        },
      ],
    });
    const diffs = diffDays(snap, makeSnapshot(closedCfg), ["2026-12-15"], {
      partySize: 2,
      channel: "online",
      now,
    });
    expect(diffs[0]?.removed.length).toBe(slots.length);

    const offers = rebookOffers(
      snap,
      { startTime: new Date("2026-12-15T19:00:00Z"), partySize: 2 },
      now
    );
    expect(offers.kind).toBe("offers");

    const projected = projectLegacyOperatingHoursV2(makeConfig());
    expect(projected.monday).toEqual({ open: "17:00", close: "23:00" });
  });

  it("tracks buffers, service dates, applyChangesV2 and stillClosedAfterReopenV2", () => {
    const buffered = makeConfig({
      weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `wss-${weekday}`,
        weeklyScheduleId: "ws-default",
        venueServiceId: "vs-dinner",
        weekday,
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1380,
        seating: { version: 1 as const, interval: 30 },
        bookingTypes: ["online", "phone"],
        rules: { bufferMinutes: 15 },
      })),
    });
    const buf = conflictBufferAtV2(makeSnapshot(buffered), new Date("2026-12-15T18:00:00Z"));
    expect(buf?.forNew).toBe(15);

    expect(currentServiceDateV2(makeSnapshot(), new Date("2026-12-15T18:00:00Z"))).toBe(
      "2026-12-15"
    );
    expect(lastServiceDateV2(makeSnapshot(), new Date("2026-12-15T10:00:00Z"))).toBe("2026-12-14");

    const exc: DateException = {
      id: "ex-a",
      kind: "closed",
      startsOn: "2026-12-24",
      endsOn: "2026-12-26",
      source: "manual",
    };
    const next = applyChangesV2(
      makeConfig(),
      { upsert: { dateExceptions: [exc] }, remove: {} },
      now.toISOString()
    );
    expect(next.dateExceptions).toHaveLength(1);
    const overlap = stillClosedAfterReopenV2(
      next,
      { kind: "exception", exception: exc },
      "2026-12-24"
    );
    expect(overlap.everyDate).toBe(false);
  });

  it("currentServiceDateV2 returns today when neither today nor yesterday's overnight service is open", () => {
    // 08:00 UTC: today's 17:00 dinner service hasn't opened, and yesterday's
    // dinner service (17:00-23:00, same calendar day) doesn't run past
    // midnight into this minute either, so neither branch of "is it still
    // yesterday's overnight service" applies and today is returned.
    expect(currentServiceDateV2(makeSnapshot(), new Date("2026-12-15T08:00:00Z"))).toBe(
      "2026-12-15"
    );
  });

  it("lastServiceDateV2 looks back past multiple closed days, and falls back to yesterday when the whole lookback window is closed", () => {
    const closedTwoDays = makeConfig({
      dateExceptions: [
        {
          id: "ex-closed-run",
          kind: "closed",
          startsOn: "2026-12-13",
          endsOn: "2026-12-14",
          source: "manual",
        },
      ],
    });
    // 10:00 UTC on 2026-12-15, before today's 17:00 opening: today has no
    // opened service yet, and the two days immediately before it are closed,
    // so the loop must walk past both to reach 2026-12-12.
    expect(lastServiceDateV2(makeSnapshot(closedTwoDays), new Date("2026-12-15T10:00:00Z"))).toBe(
      "2026-12-12"
    );

    const closedWholeWindow = makeConfig({
      dateExceptions: [
        {
          id: "ex-closed-week",
          kind: "closed",
          startsOn: "2026-12-08",
          endsOn: "2026-12-14",
          source: "manual",
        },
      ],
    });
    // Every day in the 7-day lookback (2026-12-08..2026-12-14) is closed, so
    // the loop exhausts it and falls back to yesterday.
    expect(
      lastServiceDateV2(makeSnapshot(closedWholeWindow), new Date("2026-12-15T10:00:00Z"))
    ).toBe("2026-12-14");
  });

  it("freeCombinationsV2 respects date-exception rules and turnover buffer", () => {
    const dayIso = "2026-06-15"; // Monday
    const now = new Date("2026-06-15T12:00:00.000Z");
    const tables: EngineTable[] = [
      {
        id: "t1",
        name: "T1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 0,
      },
      {
        id: "t2",
        name: "T2",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 1,
      },
      {
        id: "t3",
        name: "T3",
        capacity: 2,
        minCovers: 1,
        maxCovers: 2,
        isActive: true,
        priority: 2,
      },
    ];
    const combo8: EngineTableCombination = {
      id: "comb-1",
      name: "T1 + T2",
      tableIds: ["t1", "t2"],
      minSeats: 5,
      maxSeats: 8,
      isActive: true,
    };
    const v2Snap: BookingSnapshotV2 = {
      timezone: "UTC",
      config: {
        weeklySchedules: [{ id: "ws-1", name: "Regular", isDefault: true }],
        weeklyScheduleServices: [],
        venueServices: [{ id: "vs-1", name: "Dinner", position: 0 }],
        dateExceptions: [
          {
            id: "ex-1",
            kind: "different_hours",
            startsOn: dayIso,
            endsOn: dayIso,
            source: "manual",
            deletedAt: null,
            services: {
              version: 1,
              services: [
                {
                  venueServiceId: "vs-1",
                  opensAt: 17 * 60,
                  lastSeatingAt: 22 * 60,
                  closesAt: 23 * 60,
                  seating: { version: 1, interval: 30 },
                  bookingTypes: ["online", "phone"],
                  rules: { bufferMinutes: 30 },
                },
              ],
            },
          },
        ],
        availabilityBlocks: [],
        availabilityBlockTables: [],
      },
      tables,
      combinations: [combo8],
      reservations: [
        {
          id: "r1",
          tableId: "t1",
          startTime: new Date(`${dayIso}T17:00:00.000Z`),
          endTime: new Date(`${dayIso}T17:45:00.000Z`),
          partySize: 4,
        },
      ],
      holds: [],
      settings: { defaultReservationDuration: 90 },
    };
    const day = resolveDaySummaryV2(v2Snap, dayIso);
    // 18:00 is only 15m after r1 ended at 17:45, violating the 30m exception buffer.
    const blocked = freeCombinationsV2(
      v2Snap,
      day,
      18 * 60,
      8,
      new Date(`${dayIso}T18:00:00.000Z`),
      now
    );
    expect(blocked).toEqual([]);

    // 18:30 is 45m after r1 ended at 17:45, so the combination is free again.
    const open = freeCombinationsV2(
      v2Snap,
      day,
      18 * 60 + 30,
      8,
      new Date(`${dayIso}T18:30:00.000Z`),
      now
    );
    expect(open.map((m) => m.combinationId)).toEqual(["comb-1"]);
  });

  it("freeCombinationsV2 excludes a combination only when a table closure covers one of its member tables", () => {
    // Mirrors freeTablesV2's closure handling (resolve-day-v2.ts), but for the
    // auto-select combination path, which no test previously drove with any
    // closure present in day.closures (coverage showed its hasTableClosure
    // check as a zero-hit function).
    const combo: EngineTableCombination = {
      id: "combo-24",
      name: "T2 + T4",
      tableIds: ["t-2", "t-4"],
      minSeats: 5,
      maxSeats: 6,
      isActive: true,
    };
    const dayIso = "2026-12-14"; // Monday
    const start = new Date(`${dayIso}T18:00:00.000Z`);

    const unrelatedConfig = makeConfig({
      availabilityBlocks: [
        {
          id: "blk-other-table",
          targetKind: "table",
          tableIds: ["t-9"],
          startsOn: dayIso,
          endsOn: dayIso,
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    const unrelatedSnap = makeSnapshot(unrelatedConfig, { combinations: [combo] });
    const unrelatedDay = resolveDaySummaryV2(unrelatedSnap, dayIso);
    expect(
      freeCombinationsV2(unrelatedSnap, unrelatedDay, 18 * 60, 6, start, now).map(
        (m) => m.combinationId
      )
    ).toEqual(["combo-24"]);

    const memberBlockedConfig = makeConfig({
      availabilityBlocks: [
        {
          id: "blk-member-table",
          targetKind: "table",
          tableIds: ["t-2"],
          startsOn: dayIso,
          endsOn: dayIso,
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    const memberBlockedSnap = makeSnapshot(memberBlockedConfig, { combinations: [combo] });
    const memberBlockedDay = resolveDaySummaryV2(memberBlockedSnap, dayIso);
    expect(freeCombinationsV2(memberBlockedSnap, memberBlockedDay, 18 * 60, 6, start, now)).toEqual(
      []
    );
  });

  it("enforces DateException.bookingOpensAt (not_released) on online channel and skips it on phone", () => {
    const config = makeConfig({
      dateExceptions: [
        {
          id: "ex-release",
          kind: "different_hours",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          bookingOpensAt: "2026-12-20T10:00:00.000Z",
          services: null,
          source: "manual",
        },
      ],
    });
    const snap = makeSnapshot(config);
    const start = new Date("2026-12-24T18:00:00.000Z");
    const preReleaseNow = new Date("2026-12-10T12:00:00.000Z");
    const postReleaseNow = new Date("2026-12-20T10:00:00.000Z");

    const preOnline = runPipelineV2(
      snap,
      { start, partySize: 2, channel: "online" },
      preReleaseNow
    );
    expect(preOnline.outcome).toBe("unavailable");
    expect(preOnline.code).toBe("not_released");
    expect(preOnline.stoppedAt).toBe(2);

    // Also blocks listing slots online before release.
    expect(listSlotsV2(snap, "2026-12-24", 2, "online", preReleaseNow)).toEqual([]);

    // Phone channel bypasses Gate 2 (ADR-038).
    const prePhone = runPipelineV2(snap, { start, partySize: 2, channel: "phone" }, preReleaseNow);
    expect(prePhone.outcome).toBe("available");

    // At/after bookingOpensAt, online booking is allowed.
    const postOnline = runPipelineV2(
      snap,
      { start, partySize: 2, channel: "online" },
      postReleaseNow
    );
    expect(postOnline.outcome).toBe("available");
  });

  it("rejects bookings whose seating interval overlaps a windowed table AvailabilityBlock", () => {
    const config = makeConfig({
      availabilityBlocks: [
        {
          id: "blk-t2",
          targetKind: "table",
          tableIds: ["t-2"],
          startsOn: "2026-12-15",
          endsOn: "2026-12-15",
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, from: 20 * 60, to: 22 * 60 },
          source: "manual",
        },
      ],
      availabilityBlockTables: [{ blockId: "blk-t2", tableId: "t-2" }],
    });
    const snap = makeSnapshot(config);

    // Party of 2 (75 min default) at 19:00 runs 19:00-20:15, overlapping 20:00-22:00 block on t-2.
    const overlapping = runPipelineV2(
      snap,
      {
        start: new Date("2026-12-15T19:00:00.000Z"),
        partySize: 2,
        channel: "online",
        tableId: "t-2",
      },
      now
    );
    expect(overlapping.outcome).toBe("unavailable");
    expect(overlapping.code).toBe("no_table");

    // Party of 2 (75 min default) at 18:30 runs 18:30-19:45, ending before the 20:00 block -> allowed.
    const beforeBlock = runPipelineV2(
      snap,
      {
        start: new Date("2026-12-15T18:30:00.000Z"),
        partySize: 2,
        channel: "online",
        tableId: "t-2",
      },
      now
    );
    expect(beforeBlock.outcome).toBe("available");

    // Party of 2 (75 min default) at 18:45 (phone bypasses grid) runs 18:45-20:00, abutting 20:00 block -> allowed.
    const abutting = runPipelineV2(
      snap,
      {
        start: new Date("2026-12-15T18:45:00.000Z"),
        partySize: 2,
        channel: "phone",
        tableId: "t-2",
      },
      now
    );
    expect(abutting.outcome).toBe("available");
  });
});
