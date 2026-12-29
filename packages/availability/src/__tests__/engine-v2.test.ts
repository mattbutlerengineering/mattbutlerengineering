import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2, DateException, AvailabilityBlock } from "@mbe/types";
import {
  applyChangesV2,
  createPipelineV2,
  currentServiceDateV2,
  diffDaysV2,
  expandSectionBlocks,
  listSlotsV2,
  rebookOffersV2,
  runPipelineV2,
  stillClosedAfterReopenV2,
  traceDayV2,
  turnMinutesAtV2,
  type BookingSnapshotV2,
} from "../index.js";

function baseConfig(overrides: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 {
  return {
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0, archivedAt: null }],
    weeklySchedules: [{ id: "ws-default", name: "Default", isDefault: true, archivedAt: null }],
    weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `wss-${weekday}`,
      weeklyScheduleId: "ws-default",
      venueServiceId: "vs-dinner",
      weekday,
      opensAt: 1020, // 17:00
      lastSeatingAt: 1200, // 20:00
      closesAt: 1320, // 22:00
      seating: { version: 1 as const, interval: 60 },
      bookingTypes: ["online", "phone"] as ("online" | "phone")[],
    })),
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

function makeSnapshot(config: AvailabilityConfigV2 = baseConfig()): BookingSnapshotV2 {
  return {
    timezone: "UTC",
    config: {
      ...config,
      availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, new Map()),
    },
    tables: [
      {
        id: "t1",
        name: "T1",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 1,
      },
    ],
    reservations: [],
    holds: [],
    settings: {
      defaultReservationDuration: 90,
      maxPartySize: 6,
      pacingRules: [{ timeWindowMinutes: 60, maxCoversPerSlot: 10 }],
    },
  };
}

describe("engine-v2", () => {
  const now = new Date("2026-11-01T12:00:00.000Z");

  it("listSlotsV2 lists open seatings and respects blocks and closed exceptions", () => {
    const snap = makeSnapshot(
      baseConfig({
        availabilityBlocks: [
          {
            id: "blk-1",
            targetKind: "venue",
            startsOn: "2026-11-02",
            endsOn: "2026-11-02",
            repeatWeekdays: [],
            excludedDates: [],
            window: { version: 1, from: 1080, to: 1140 }, // blocks 18:00
            source: "manual",
          },
        ],
      })
    );
    const slots = listSlotsV2(snap, "2026-11-02", 2, "online", now);
    expect(slots.map((s) => s.minute)).toEqual([1020, 1140, 1200]);
    expect(slots.every((s) => s.available)).toBe(true);
  });

  it("runPipelineV2 and createPipelineV2 enforce closed days, table blocks, and pacing caps", () => {
    const snap = makeSnapshot(
      baseConfig({
        dateExceptions: [
          {
            id: "exc-pace",
            kind: "different_hours",
            startsOn: "2026-11-02",
            endsOn: "2026-11-02",
            services: null,
            pacingCap: 2,
            source: "tonight",
          },
        ],
        availabilityBlocks: [
          {
            id: "blk-tbl",
            targetKind: "table",
            tableIds: ["t1"],
            startsOn: "2026-11-03",
            endsOn: "2026-11-03",
            repeatWeekdays: [],
            excludedDates: [],
            window: null,
            source: "manual",
          },
        ],
      })
    );
    const cached = createPipelineV2(snap);
    // Party of 4 exceeds Tonight pacingCap=2
    const paced = runPipelineV2(
      snap,
      { start: new Date("2026-11-02T17:00:00.000Z"), partySize: 4, channel: "phone" },
      now
    );
    expect(paced.outcome).toBe("needs_override");
    expect(paced.softLimits).toEqual(["pacing"]);

    const blocked = cached(
      {
        start: new Date("2026-11-03T17:00:00.000Z"),
        partySize: 2,
        channel: "phone",
        tableId: "t1",
      },
      now
    );
    expect(blocked.outcome).toBe("unavailable");
    expect(blocked.code).toBe("no_table");
    expect(blocked.steps.find((s) => s.status === "stop")?.facts.tableIssue).toBe("table_blocked");
  });

  it("traceDayV2 explains removed times and maps V2 layers to wire layers", () => {
    const snap = makeSnapshot(
      baseConfig({
        availabilityBlocks: [
          {
            id: "blk-chan",
            targetKind: "channel",
            channels: ["online"],
            startsOn: "2026-11-02",
            endsOn: "2026-11-02",
            repeatWeekdays: [],
            excludedDates: [],
            window: null,
            source: "pause",
          },
        ],
      })
    );
    const trace = traceDayV2(snap, "2026-11-02", { partySize: 2, now, channel: "online" });
    expect(trace.times.length).toBeGreaterThan(0);
    expect(
      trace.times.every((t) => t.outcome === "removed" && t.reason?.code === "booking_paused")
    ).toBe(true);
    expect(trace.day.explanation.some((l) => l.kind === "schedule")).toBe(true);
    expect(trace.day.explanation.some((l) => l.kind === "closure")).toBe(true);
  });

  it.each([
    { venueMax: 6, online: 6 },
    { venueMax: undefined, online: 0 },
  ])(
    "traceDayV2 says a party is under the service's minimum, venue max $venueMax (#14746)",
    ({ venueMax, online }) => {
      const base = makeSnapshot(
        baseConfig({
          weeklyScheduleServices: baseConfig().weeklyScheduleServices.map((s) => ({
            ...s,
            rules: { version: 1 as const, partyRange: { min: 3 } },
          })),
        })
      );
      const snap = { ...base, settings: { ...base.settings, maxPartySize: venueMax } };
      const small = traceDayV2(snap, "2026-11-02", { partySize: 2, now, channel: "online" });
      expect(small.times[0]?.reason).toEqual({
        code: "party_size",
        partySize: 2,
        maxPartySize: online,
        minPartySize: 3,
      });
    }
  );

  it("traceDayV2 leaves the minimum out for a party over the maximum (#14746)", () => {
    const snap = makeSnapshot(
      baseConfig({
        weeklyScheduleServices: baseConfig().weeklyScheduleServices.map((s) => ({
          ...s,
          rules: { version: 1 as const, partyRange: { min: 2, max: 3 } },
        })),
      })
    );
    const large = traceDayV2(snap, "2026-11-02", { partySize: 4, now, channel: "online" });
    expect(large.times[0]?.reason).toEqual({
      code: "party_size",
      partySize: 4,
      maxPartySize: 3,
    });
  });

  it("currentServiceDateV2 returns yesterday during a past-midnight service", () => {
    const config = baseConfig({
      weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `wss-${weekday}`,
        weeklyScheduleId: "ws-default",
        venueServiceId: "vs-dinner",
        weekday,
        opensAt: 1320, // 22:00
        lastSeatingAt: 1500, // 01:00
        closesAt: 1560, // 02:00
        seating: { version: 1 as const, interval: 30 },
        bookingTypes: ["online", "phone"] as ("online" | "phone")[],
      })),
    });
    const snap = makeSnapshot(config);
    expect(currentServiceDateV2(snap, new Date("2026-11-02T00:30:00.000Z"))).toBe("2026-11-01");
  });

  it("diffDaysV2 reports added and removed seating minutes", () => {
    const before = makeSnapshot();
    const after = makeSnapshot(
      baseConfig({
        dateExceptions: [
          {
            id: "exc-closed",
            kind: "closed",
            startsOn: "2026-11-02",
            endsOn: "2026-11-02",
            source: "manual",
          },
        ],
      })
    );
    const diffs = diffDaysV2(before, after, ["2026-11-02", "2026-11-03"], {
      partySize: 2,
      channel: "online",
      now,
    });
    expect(diffs[0]).toEqual({
      serviceDate: "2026-11-02",
      added: [],
      removed: [1020, 1080, 1140, 1200],
    });
    expect(diffs[1]).toEqual({ serviceDate: "2026-11-03", added: [], removed: [] });
  });

  it("rebookOffersV2 returns up to 3 nearest offers across days", () => {
    const snap = makeSnapshot();
    const res = rebookOffersV2(
      snap,
      { startTime: new Date("2026-11-02T18:00:00.000Z"), partySize: 2 },
      now
    );
    expect(res.kind).toBe("offers");
    if (res.kind === "offers") {
      expect(res.slots).toHaveLength(3);
      expect(res.slots.every((s) => s.start.toISOString() !== "2026-11-02T18:00:00.000Z")).toBe(
        true
      );
    }
  });

  it("applyChangesV2 archives removed schedules/services and updates block join rows", () => {
    const next = applyChangesV2(
      baseConfig(),
      {
        upsert: {
          availabilityBlocks: [
            {
              id: "blk-t1",
              targetKind: "table",
              tableIds: ["t1"],
              startsOn: "2026-11-05",
              endsOn: "2026-11-05",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
          ],
        },
        remove: { venueServices: ["vs-dinner"] },
      },
      "2026-11-01T12:00:00.000Z"
    );
    expect(next.venueServices[0]?.archivedAt).toBe("2026-11-01T12:00:00.000Z");
    expect(next.availabilityBlockTables).toEqual([{ blockId: "blk-t1", tableId: "t1" }]);
  });

  it("stillClosedAfterReopenV2 detects broader enclosing closures", () => {
    const exc: DateException = {
      id: "exc-day",
      kind: "closed",
      startsOn: "2026-11-05",
      endsOn: "2026-11-05",
      source: "manual",
    };
    const blk: AvailabilityBlock = {
      id: "blk-svc",
      targetKind: "service",
      venueServiceId: "vs-dinner",
      startsOn: "2026-11-05",
      endsOn: "2026-11-05",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual",
    };
    const overlap = stillClosedAfterReopenV2(
      { dateExceptions: [exc], availabilityBlocks: [blk] },
      { kind: "block", block: blk },
      "2026-11-01"
    );
    expect(overlap.everyDate).toBe(true);
    expect(overlap.by.map((b) => b.ruleId)).toEqual(["exc-day"]);
  });

  describe("a section and its tables (#14675)", () => {
    const base = {
      startsOn: "2026-11-05",
      endsOn: "2026-11-05",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual" as const,
    };
    const patio: AvailabilityBlock = {
      ...base,
      id: "blk-patio",
      targetKind: "section",
      sectionId: "patio",
    };
    const tables = (...tableIds: string[]): AvailabilityBlock => ({
      ...base,
      id: "blk-tables",
      targetKind: "table",
      tableIds,
    });
    const membership = new Map([["patio", ["p1", "p2"]]]);
    const afterReopening = (
      target: AvailabilityBlock,
      other: AvailabilityBlock,
      members?: ReadonlyMap<string, readonly string[]>
    ) =>
      stillClosedAfterReopenV2(
        { dateExceptions: [], availabilityBlocks: [target, other] },
        { kind: "block", block: target },
        "2026-11-01",
        members
      );

    it("a blocked table elsewhere does not keep a reopened section closed", () => {
      expect(afterReopening(patio, tables("bar"), membership)).toEqual({
        everyDate: false,
        by: [],
      });
      expect(afterReopening(patio, tables("bar"))).toEqual({ everyDate: false, by: [] });
    });

    it("one blocked table of the section does not keep all of it closed", () => {
      expect(afterReopening(patio, tables("p1"), membership).everyDate).toBe(false);
    });

    it("a block on every table of the section keeps it closed", () => {
      expect(afterReopening(patio, tables("p1", "p2", "bar"), membership).everyDate).toBe(true);
    });

    it("a closed section keeps its own table closed, and no other", () => {
      expect(afterReopening(tables("p1"), patio, membership).everyDate).toBe(true);
      expect(afterReopening(tables("bar"), patio, membership).everyDate).toBe(false);
    });
  });

  it("applies per-service partyRange and durationRules in V2 pipeline and slot listing (#12842)", () => {
    const config = baseConfig({
      weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `wss-${weekday}`,
        weeklyScheduleId: "ws-default",
        venueServiceId: "vs-dinner",
        weekday,
        opensAt: 1020, // 17:00
        lastSeatingAt: 1200, // 20:00
        closesAt: 1320, // 22:00
        seating: { version: 1 as const, interval: 60 },
        bookingTypes: ["online", "phone"] as ("online" | "phone")[],
        rules: {
          version: 1 as const,
          partyRange: { min: 2, max: 3 },
          durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 150 }],
        },
      })),
    });
    const snap: BookingSnapshotV2 = {
      ...makeSnapshot(config),
      settings: {
        defaultReservationDuration: 60,
        maxPartySize: 6,
        durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 60 }],
      },
      reservations: [
        {
          id: "r-1900",
          tableId: "t1",
          startTime: new Date("2026-11-02T19:00:00.000Z"),
          endTime: new Date("2026-11-02T20:00:00.000Z"),
          partySize: 2,
        },
      ],
    };

    // partyRange.max = 3 tightens venue maxPartySize = 6 (test at 20:00 where t1 is free)
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-11-02T20:00:00.000Z"), partySize: 4, channel: "online" },
        now
      )
    ).toMatchObject({ outcome: "unavailable", code: "party_size", stoppedAt: 4 });
    expect(
      runPipelineV2(
        snap,
        { start: new Date("2026-11-02T20:00:00.000Z"), partySize: 1, channel: "phone" },
        now
      )
    ).toMatchObject({ outcome: "needs_override", code: "party_size", stoppedAt: 4 });

    // durationRules = 150 min makes 17:00 run to 19:30, conflicting with 19:00 booking on t1
    const slots = listSlotsV2(snap, "2026-11-02", 2, "online", now);
    expect(slots.find((s) => s.minute === 1020)).toMatchObject({
      available: false,
      reason: "no_table",
    });
    expect(slots.find((s) => s.minute === 1200)).toMatchObject({
      available: true,
    });
  });

  describe("turnMinutesAtV2 (#14742)", () => {
    const rule = (durationMinutes: number) => ({
      version: 1 as const,
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes }],
    });
    const lateDinner = (overrides: Partial<AvailabilityConfigV2> = {}) =>
      baseConfig({
        weeklyScheduleServices: baseConfig().weeklyScheduleServices.map((s) => ({
          ...s,
          lastSeatingAt: 1470, // 00:30
          closesAt: 1500, // 01:00
          rules: rule(150),
        })),
        ...overrides,
      });

    it("uses last night's service for a start after midnight", () => {
      const snap = makeSnapshot(lateDinner());
      expect(turnMinutesAtV2(snap, new Date("2026-11-03T00:30:00.000Z"), 2)).toBe(150);
    });

    it("uses the turn times of a day with different hours, and only on that day", () => {
      const snap = makeSnapshot(
        lateDinner({
          dateExceptions: [
            {
              id: "exc-turn",
              kind: "different_hours",
              startsOn: "2026-11-02",
              endsOn: "2026-11-02",
              services: {
                version: 1,
                services: [
                  {
                    venueServiceId: "vs-dinner",
                    opensAt: 1020,
                    lastSeatingAt: 1200,
                    closesAt: 1320,
                    seating: { version: 1, interval: 60 },
                    bookingTypes: ["online"],
                    rules: rule(45),
                  },
                ],
              },
              source: "manual",
            },
          ],
        })
      );
      expect(turnMinutesAtV2(snap, new Date("2026-11-02T18:00:00.000Z"), 2)).toBe(45);
      expect(turnMinutesAtV2(snap, new Date("2026-11-03T18:00:00.000Z"), 2)).toBe(150);
    });

    it("uses the standard length for the party outside every service", () => {
      const snap = makeSnapshot(lateDinner());
      expect(turnMinutesAtV2(snap, new Date("2026-11-02T10:00:00.000Z"), 2)).toBe(75);
    });
  });
});
