import { describe, it, expect, vi } from "vitest";
import type { AvailabilityConfigV2, PreviewAvailabilityV2Parsed } from "@mbe/types";
import {
  MAX_PREVIEWED_PARTY_SIZES,
  SEATING_WINDOW_MINUTES,
  buildSeatingDraftV2,
  estimateNewSeating,
  type WhatIfDeps,
  type SearchRow,
} from "./lost-demand-what-if.js";
import { previewAvailabilityConfigV2, type PreviewOutcomeV2 } from "./availability-config-v2.js";
import type { StoreClient } from "./availability-config-shared.js";

const DINNER = 17 * 60;
const baseConfig: AvailabilityConfigV2 = {
  venueServices: [{ id: "vs1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "ws1",
    venueServiceId: "vs1",
    weekday,
    opensAt: DINNER,
    lastSeatingAt: 21 * 60,
    closesAt: 22 * 60 + 30,
    seating: { version: 1, interval: 30 },
    bookingTypes: ["online"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

// 2026-11-24 is a Tuesday (2); 2026-12-01 is the next one.
const NOW = new Date("2026-11-24T20:00:00.000Z");
const NINE_THIRTY = 21 * 60 + 30;

function okPreview(added: number[]): PreviewOutcomeV2 {
  return {
    kind: "ok",
    result: {
      version: 1,
      days: [{ serviceDate: "2026-12-01", added, removed: [] }],
      focusDay: {} as never,
      stranded: { total: 0, offset: 0, items: [] },
    },
  };
}

function deps(over: Partial<WhatIfDeps> & { rows?: SearchRow[] } = {}): WhatIfDeps {
  const { rows = [], ...rest } = over;
  return {
    getConfigV2: vi.fn(async () => ({ config: baseConfig })),
    today: vi.fn(async () => "2026-11-24"),
    readSearches: vi.fn(async () => rows),
    previewV2: vi.fn(async () => okPreview([NINE_THIRTY])),
    ...rest,
  };
}

const params = { venueId: "v1", weekday: 2, minute: NINE_THIRTY, now: NOW };

function fakePreviewClient(config: AvailabilityConfigV2) {
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    $executeRawUnsafe: vi.fn(async () => 0),
    venue: {
      findUnique: vi.fn(async () => ({
        ianaTimezone: "America/Los_Angeles",
        settings: {},
        operatingHours: null,
        availabilityVersion: 1,
      })),
    },
    venueService: {
      findMany: vi.fn(async () => config.venueServices.map((s) => ({ ...s, archivedAt: null }))),
    },
    weeklySchedule: {
      findMany: vi.fn(async () => config.weeklySchedules.map((s) => ({ ...s, archivedAt: null }))),
    },
    weeklyScheduleService: {
      findMany: vi.fn(async () =>
        config.weeklyScheduleServices.map((s) => ({ ...s, rules: s.rules ?? {} }))
      ),
    },
    dateException: {
      findMany: vi.fn(async () => []),
    },
    availabilityBlock: {
      findMany: vi.fn(async () => []),
    },
    table: { findMany: vi.fn(async () => []) },
    floorPlanSection: { findMany: vi.fn(async () => []) },
    reservation: { findMany: vi.fn(async () => []) },
  };
  return {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>): Promise<T> => fn(tx),
  } as unknown as StoreClient;
}

describe("buildSeatingDraftV2", () => {
  it("extends the nearest service and lists the existing times plus the candidate", () => {
    const draft = buildSeatingDraftV2(baseConfig, "2026-12-01", NINE_THIRTY);
    expect(draft.kind).toBe("draft");
    if (draft.kind !== "draft") return;
    const exc = draft.changes.upsert.dateExceptions?.[0];
    expect(exc).toMatchObject({
      kind: "different_hours",
      startsOn: "2026-12-01",
      endsOn: "2026-12-01",
      source: "manual",
    });
    const svc = exc?.kind === "different_hours" ? exc.services?.services[0] : undefined;
    expect(svc?.lastSeatingAt).toBe(NINE_THIRTY);
    expect(svc?.closesAt).toBeGreaterThanOrEqual(NINE_THIRTY + 60);
    expect(svc?.seating).toEqual({
      version: 1,
      fixed: expect.arrayContaining([DINNER, 21 * 60, NINE_THIRTY]),
    });
  });

  it("keeps every booking rule of the service, party sizes and turn times too (#14833)", () => {
    const rules = {
      version: 1 as const,
      pacing: { covers: 20, windowMinutes: 15 },
      bufferMinutes: 15,
      partyRange: { max: 4 },
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 150 }],
    };
    const config: AvailabilityConfigV2 = {
      ...baseConfig,
      weeklyScheduleServices: baseConfig.weeklyScheduleServices.map((s) => ({ ...s, rules })),
    };
    const draft = buildSeatingDraftV2(config, "2026-12-01", NINE_THIRTY);
    const exc = draft.kind === "draft" ? draft.changes.upsert.dateExceptions?.[0] : undefined;
    const svc = exc?.kind === "different_hours" ? exc.services?.services[0] : undefined;
    expect(svc?.rules).toEqual(rules);
  });

  it("keeps the covers cap of the special hours it replaces (#14943)", () => {
    const capped = {
      id: "ex-cap",
      kind: "different_hours" as const,
      startsOn: "2026-12-01",
      endsOn: "2026-12-01",
      services: null,
      pacingCap: 8,
      source: "manual" as const,
    };
    const draft = buildSeatingDraftV2(
      { ...baseConfig, dateExceptions: [capped] },
      "2026-12-01",
      NINE_THIRTY
    );
    expect(draft.kind === "draft" && draft.changes).toMatchObject({
      upsert: { dateExceptions: [{ pacingCap: 8 }] },
      remove: { dateExceptions: ["ex-cap"] },
    });
  });

  it("is closed when the weekday has no service", () => {
    const closed: AvailabilityConfigV2 = { ...baseConfig, weeklyScheduleServices: [] };
    expect(buildSeatingDraftV2(closed, "2026-12-01", NINE_THIRTY)).toEqual({ kind: "closed" });
  });
});

describe("buildSeatingDraftV2 through previewAvailabilityConfigV2", () => {
  const run = async (minute: number) => {
    const draft = buildSeatingDraftV2(baseConfig, "2026-12-01", minute);
    if (draft.kind !== "draft") throw new Error("expected a draft");
    return previewAvailabilityConfigV2(
      {
        venueId: "v1",
        body: {
          draft: { changes: draft.changes },
          scope: { from: "2026-12-01" },
          focusDate: "2026-12-01",
          strandedOffset: 0,
          compareWith: "saved",
          partySize: 2,
        },
        now: NOW,
      },
      fakePreviewClient(baseConfig)
    );
  };

  it("adds exactly the candidate time on the focus date and nothing on other days", async () => {
    const plan = await run(NINE_THIRTY);
    expect(plan.kind).toBe("ok");
    if (plan.kind !== "ok") return;
    expect(plan.result.days[0]).toMatchObject({ serviceDate: "2026-12-01", added: [NINE_THIRTY] });
    const wednesday = plan.result.days.find((d) => d.serviceDate === "2026-12-02");
    expect(wednesday?.added).toEqual([]);
  });

  it("adds nothing when the time is already listed", async () => {
    const plan = await run(20 * 60);
    expect(plan.kind === "ok" && plan.result.days[0]?.added).toEqual([]);
  });
});

describe("estimateNewSeating", () => {
  it("counts Tuesday searches inside the window and ignores other weekdays and hours", async () => {
    const d = deps({
      rows: [
        { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 4 },
        { date: "2026-11-17", requestedMinute: 21 * 60 + 5, partySize: 4, searches: 3 },
        { date: "2026-11-17", requestedMinute: 19 * 60, partySize: 2, searches: 9 },
        { date: "2026-11-20", requestedMinute: NINE_THIRTY, partySize: 2, searches: 7 },
      ],
    });
    const result = await estimateNewSeating(params, d);
    expect(result.outcome).toBe("estimated");
    expect(result.searches).toBe(7);
    expect(result.windowStart).toBe(NINE_THIRTY - SEATING_WINDOW_MINUTES);
    expect(result.windowEnd).toBe(NINE_THIRTY + SEATING_WINDOW_MINUTES);
    expect(result.from).toBe("2026-10-28");
    expect(result.to).toBe("2026-11-24");
  });

  it("keeps whole-day (-1) misses apart, never in the hour", async () => {
    const d = deps({
      rows: [
        { date: "2026-11-24", requestedMinute: -1, partySize: 2, searches: 5 },
        { date: "2026-11-23", requestedMinute: -1, partySize: 2, searches: 8 },
        { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 1 },
      ],
    });
    const result = await estimateNewSeating(params, d);
    expect(result.searches).toBe(1);
    expect(result.anyTimeSearches).toBe(5);
  });

  it("honours the party range", async () => {
    const d = deps({
      rows: [
        { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 4 },
        { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 6, searches: 3 },
      ],
    });
    const result = await estimateNewSeating({ ...params, minParty: 5, maxParty: 8 }, d);
    expect(result.searches).toBe(3);
    expect(result.minParty).toBe(5);
    expect(result.maxParty).toBe(8);
  });

  it("drops party sizes the previewed seating would not list (no table fits)", async () => {
    const previewV2 = vi.fn(async (_v: string, body: PreviewAvailabilityV2Parsed) =>
      okPreview(body.partySize > 4 ? [] : [NINE_THIRTY])
    );
    const d = deps({
      previewV2,
      rows: [
        { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 4 },
        { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 8, searches: 3 },
      ],
    });
    const result = await estimateNewSeating(params, d);
    expect(result.searches).toBe(4);
    expect(previewV2).toHaveBeenCalledTimes(2);
  });

  it("reports already_offered when the preview adds nothing for any party", async () => {
    const d = deps({
      previewV2: vi.fn(async () => okPreview([])),
      rows: [{ date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 4 }],
    });
    const result = await estimateNewSeating(params, d);
    expect(result.outcome).toBe("already_offered");
    expect(result.searches).toBe(0);
  });

  it("reports blocked when the preview refuses the draft", async () => {
    const d = deps({
      previewV2: vi.fn(async () => ({ kind: "invalid", issues: [] }) as PreviewOutcomeV2),
      rows: [{ date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 4 }],
    });
    expect((await estimateNewSeating(params, d)).outcome).toBe("blocked");
  });

  it("reports closed without previewing when the weekday has no service", async () => {
    const d = deps({
      getConfigV2: vi.fn(async () => ({
        config: { ...baseConfig, weeklyScheduleServices: [] },
      })),
    });
    const result = await estimateNewSeating(params, d);
    expect(result.outcome).toBe("closed");
    expect(d.previewV2).not.toHaveBeenCalled();
  });

  describe("a venue open past midnight (#14865)", () => {
    const openUntil = (lastSeatingAt: number): AvailabilityConfigV2 => ({
      ...baseConfig,
      weeklyScheduleServices: baseConfig.weeklyScheduleServices.map((s) => ({
        ...s,
        lastSeatingAt,
        closesAt: 26 * 60,
      })),
    });
    const estimateHalfPastMidnight = (config: AvailabilityConfigV2) =>
      estimateNewSeating(
        { ...params, minute: 30 },
        deps({
          getConfigV2: vi.fn(async () => ({ config })),
          previewV2: (_venueId, body, now) =>
            previewAvailabilityConfigV2(
              { venueId: "v1", body: { ...body, partySize: 2 }, now },
              fakePreviewClient(config)
            ),
          rows: [{ date: "2026-11-24", requestedMinute: 30, partySize: 2, searches: 3 }],
        })
      );

    it("says 12:30 AM is already offered when the night runs past it", async () => {
      expect((await estimateHalfPastMidnight(openUntil(25 * 60))).outcome).toBe("already_offered");
    });

    it("adds 12:30 AM to the end of the night, not the start of the day", async () => {
      const config = openUntil(24 * 60);
      expect(await estimateHalfPastMidnight(config)).toMatchObject({
        outcome: "estimated",
        minute: 30,
        searches: 3,
      });
      const draft = buildSeatingDraftV2(config, "2026-12-01", 30);
      const exc = draft.kind === "draft" ? draft.changes.upsert.dateExceptions?.[0] : undefined;
      const svc = exc?.kind === "different_hours" ? exc.services?.services[0] : undefined;
      expect(svc).toMatchObject({ opensAt: DINNER, lastSeatingAt: 24 * 60 + 30 });
    });
  });

  it("a time near midnight stays on the same service day window", async () => {
    const d = deps({
      previewV2: vi.fn(async () => okPreview([23 * 60 + 45])),
      rows: [{ date: "2026-11-24", requestedMinute: 23 * 60 + 50, partySize: 2, searches: 2 }],
    });
    const result = await estimateNewSeating({ ...params, minute: 23 * 60 + 45 }, d);
    expect(result.windowEnd).toBe(24 * 60);
    expect(result.searches).toBe(2);
  });

  it("reports nights and searches per night for the weekday in the window", async () => {
    const d = deps({
      rows: [{ date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 6 }],
    });
    const result = await estimateNewSeating(params, d);
    // 2026-10-28..2026-11-24 holds four Tuesdays.
    expect(result.nights).toBe(4);
    expect(result.perNight).toBe(1.5);
  });

  it("caps preview runs at one per party size, busiest sizes first", async () => {
    const previewV2 = vi.fn(async () => okPreview([NINE_THIRTY]));
    const rows = Array.from({ length: 12 }, (_, i) => ({
      date: "2026-11-24",
      requestedMinute: NINE_THIRTY,
      partySize: i + 1,
      searches: i + 1,
    }));
    const result = await estimateNewSeating(params, deps({ previewV2, rows }));
    expect(previewV2).toHaveBeenCalledTimes(MAX_PREVIEWED_PARTY_SIZES);
    // Sizes 5..12 are the busiest eight; 1..4 are never previewed or counted.
    expect(result.searches).toBe(5 + 6 + 7 + 8 + 9 + 10 + 11 + 12);
  });

  it("never previews or counts a party the preview cannot seat at all", async () => {
    const previewV2 = vi.fn(async () => okPreview([NINE_THIRTY]));
    const rows = [
      { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 2, searches: 1 },
      { date: "2026-11-24", requestedMinute: NINE_THIRTY, partySize: 99, searches: 50 },
    ];
    const result = await estimateNewSeating(params, deps({ previewV2, rows }));
    expect(previewV2).toHaveBeenCalledTimes(1);
    expect(result.searches).toBe(1);
  });
});
