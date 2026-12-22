import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2, DateException } from "@mbe/types";
import {
  applyChangesV2,
  blockedTableIdsAtV2,
  conflictBufferAtV2,
  currentServiceDateV2,
  diffDays,
  expandSectionBlocks,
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
    settings: { maxPartySize: 6, maxCoversPerWindow: 20, pacingWindowMinutes: 30 },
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
});
