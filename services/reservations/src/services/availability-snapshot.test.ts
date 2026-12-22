import { describe, expect, it, vi } from "vitest";
import { listSlotsV2, resolveDayV2 } from "@mbe/availability";
import type { LoadSnapshotOptions } from "./availability-snapshot.js";
import { SNAPSHOT_QUERY_CONCURRENCY, loadAvailabilitySnapshot } from "./availability-snapshot.js";

vi.mock("./database.js", () => ({ prisma: {} }));

type Db = NonNullable<LoadSnapshotOptions["db"]>;

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const goodWeeklyScheduleService = {
  id: "wss-ok",
  venueId: "v1",
  weeklyScheduleId: "ws1",
  venueServiceId: "vs1",
  weekday: 4, // Thursday 2026-11-05
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1320,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
  rules: {},
};

const baseException = {
  kind: "closed",
  startsOn: d("2026-11-05"),
  endsOn: d("2026-11-05"),
  scheduleId: null,
  services: null,
  pacingCap: null,
  bookingOpensAt: null,
  source: "manual",
  holidayKey: null,
  guestMessage: null,
  staffNote: null,
  expiresAt: null,
  deletedAt: null,
};

const baseBlock = {
  targetKind: "venue",
  venueServiceId: null,
  channels: [],
  sectionId: null,
  startsOn: d("2026-11-05"),
  endsOn: null,
  repeatWeekdays: [],
  excludedDates: [],
  window: null,
  source: "manual",
  guestMessage: null,
  staffNote: null,
  expiresAt: null,
  deletedAt: null,
  tables: [],
};

interface FakeRows {
  venue?: Record<string, unknown>;
  venueServices?: unknown[];
  weeklySchedules?: unknown[];
  weeklyScheduleServices?: unknown[];
  dateExceptions?: unknown[];
  availabilityBlocks?: unknown[];
}

/** A venue the backfill has not reached: legacy hours only, no V2 availability rows. */
const unmigrated = (operatingHours: unknown): FakeRows => ({
  venue: { operatingHours },
  venueServices: [],
  weeklySchedules: [],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
});

const LEGACY_WEEK = {
  monday: { open: "17:00", close: "22:00" },
  tuesday: { open: "17:00", close: "22:00" },
  wednesday: { open: "17:00", close: "22:00" },
  thursday: { open: "17:00", close: "22:00" },
  friday: { open: "17:00", close: "23:00" },
  saturday: { open: "17:00", close: "23:00" },
  sunday: { open: "17:00", close: "21:00", closed: true },
};

function fakeDb(rows: FakeRows = {}) {
  const calls: string[] = [];
  const delegate = (name: string, result: unknown) => ({
    findMany: vi.fn(async () => {
      calls.push(name);
      return result;
    }),
    findUnique: vi.fn(async () => {
      calls.push(name);
      return result;
    }),
  });
  const db = {
    venue: delegate("venue", {
      ianaTimezone: "America/Los_Angeles",
      settings: { slotIntervalMinutes: 30, maxPartySize: 8, unrelated: true },
      availabilityVersion: 7,
      operatingHours: null,
      ...rows.venue,
    }),
    venueService: delegate(
      "venueService",
      rows.venueServices ?? [
        { id: "vs1", venueId: "v1", name: "Dinner", position: 0, archivedAt: null },
      ]
    ),
    weeklySchedule: delegate(
      "weeklySchedule",
      rows.weeklySchedules ?? [
        {
          id: "ws1",
          venueId: "v1",
          name: "Regular",
          isDefault: true,
          archivedAt: null,
        },
      ]
    ),
    weeklyScheduleService: delegate(
      "weeklyScheduleService",
      rows.weeklyScheduleServices ?? [goodWeeklyScheduleService]
    ),
    dateException: delegate("dateException", rows.dateExceptions ?? []),
    availabilityBlock: delegate("availabilityBlock", rows.availabilityBlocks ?? []),
    table: delegate("table", [
      {
        id: "t1",
        name: "T1",
        capacity: 4,
        minCovers: 1,
        maxCovers: null,
        isActive: true,
        priority: 0,
      },
    ]),
    reservation: delegate("reservation", []),
    reservationHold: delegate("reservationHold", []),
  };
  return { db: db as unknown as Db, calls };
}

describe("loadAvailabilitySnapshot", () => {
  const now = new Date("2026-11-01T12:00:00Z");

  it("issues the same fixed set of queries whatever the range length", async () => {
    const short = fakeDb();
    const long = fakeDb();
    await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, { db: short.db });
    await loadAvailabilitySnapshot("v1", "2026-11-05", "2027-03-05", now, { db: long.db });
    expect(short.calls).toHaveLength(9);
    expect(long.calls).toHaveLength(9);
  });

  it("returns snapshot === snapshotV2 from V2 tables", async () => {
    const { db } = fakeDb();
    const loaded = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, { db });
    expect(loaded.snapshot).toBe(loaded.snapshotV2);
  });

  it("never runs more queries at once than the pool cap, and returns the same snapshot", async () => {
    const baseline = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db: fakeDb().db,
    });

    let inFlight = 0;
    let peak = 0;
    const slow =
      (fn: (...args: never[]) => Promise<unknown>) =>
      async (...args: never[]) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        try {
          return await fn(...args);
        } finally {
          inFlight -= 1;
        }
      };
    const raw = fakeDb().db as unknown as Record<string, Record<string, never>>;
    const limited = Object.fromEntries(
      Object.entries(raw).map(([model, delegate]) => [
        model,
        Object.fromEntries(Object.entries(delegate).map(([op, fn]) => [op, slow(fn as never)])),
      ])
    ) as unknown as Db;

    vi.useFakeTimers();
    let result: Awaited<ReturnType<typeof loadAvailabilitySnapshot>>;
    try {
      const resultPromise = loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
        db: limited,
      });
      await vi.advanceTimersByTimeAsync(100);
      result = await resultPromise;
    } finally {
      vi.useRealTimers();
    }

    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(SNAPSHOT_QUERY_CONCURRENCY);
    expect(result).toEqual(baseline);
  });

  it("maps rows into a V2 snapshot with version and engine settings", async () => {
    const { db } = fakeDb();
    const { snapshot, version, warnings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db }
    );
    expect(warnings).toEqual([]);
    expect(version).toBe(7);
    expect(snapshot.timezone).toBe("America/Los_Angeles");
    expect(snapshot.settings?.slotIntervalMinutes).toBe(30);
    expect(snapshot.settings).not.toHaveProperty("unrelated");
    expect(snapshot.config.weeklyScheduleServices).toHaveLength(1);
    expect(snapshot.tables.map((t) => t.id)).toEqual(["t1"]);
  });

  it("reads the column's `{}` default as no rules, and keeps a service's pacing", async () => {
    const pacing = { version: 1, pacing: { covers: 8, windowMinutes: 30 } };
    const { db } = fakeDb({
      weeklyScheduleServices: [
        { ...goodWeeklyScheduleService, id: "plain", rules: {} },
        { ...goodWeeklyScheduleService, id: "paced", rules: pacing },
      ],
    });
    const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db,
    });
    const [plain, paced] = snapshot.config.weeklyScheduleServices;
    expect(plain).not.toHaveProperty("rules");
    expect(paced?.rules).toEqual(pacing);
  });

  it("keeps a service's bufferMinutes when the snapshot is read back", async () => {
    const rules = { version: 1, bufferMinutes: 20 };
    const { db } = fakeDb({
      weeklyScheduleServices: [{ ...goodWeeklyScheduleService, rules }],
    });
    const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db,
    });
    expect(snapshot.config.weeklyScheduleServices[0]?.rules).toEqual(rules);
  });

  it("loads a weekly schedule service with an unknown seating version as closed, with a warning", async () => {
    const { db } = fakeDb({
      weeklyScheduleServices: [
        { ...goodWeeklyScheduleService, seating: { version: 2, interval: 15 } },
      ],
    });
    const logger = { warn: vi.fn() };
    const { snapshot, warnings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db, logger }
    );
    expect(snapshot.config.weeklyScheduleServices).toEqual([]);
    expect(warnings).toEqual([
      expect.objectContaining({ table: "weekly_schedule_services", id: "wss-ok" }),
    ]);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(resolveDayV2(snapshot, "2026-11-05").services).toEqual([]);
    expect(listSlotsV2(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
  });

  it("fails closed on a date exception with an unknown kind", async () => {
    const { db } = fakeDb({
      dateExceptions: [
        {
          ...baseException,
          id: "exc-bad",
          kind: "unknown_kind",
          guestMessage: "Back soon",
        },
      ],
    });
    const { snapshot, warnings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db }
    );
    expect(snapshot.config.dateExceptions).toEqual([
      expect.objectContaining({
        id: "exc-bad",
        kind: "closed",
        startsOn: "2026-11-05",
        endsOn: "2026-11-05",
        guestMessage: "Back soon",
      }),
    ]);
    expect(warnings).toEqual([
      expect.objectContaining({ table: "date_exceptions", id: "exc-bad" }),
    ]);
    expect(resolveDayV2(snapshot, "2026-11-05").services).toEqual([]);
  });

  it("fails closed on an availability block with an unknown targetKind", async () => {
    const { db } = fakeDb({
      availabilityBlocks: [
        {
          ...baseBlock,
          id: "blk-bad",
          targetKind: "unknown_target",
          endsOn: d("2026-11-05"),
          guestMessage: "Closed",
        },
      ],
    });
    const { snapshot, warnings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db }
    );
    expect(snapshot.config.availabilityBlocks).toEqual([
      expect.objectContaining({
        id: "blk-bad",
        targetKind: "venue",
        startsOn: "2026-11-05",
        endsOn: "2026-11-05",
        guestMessage: "Closed",
      }),
    ]);
    expect(warnings).toEqual([
      expect.objectContaining({ table: "availability_blocks", id: "blk-bad" }),
    ]);
  });

  it("treats a channel block with no channels listed as closing every channel", async () => {
    const { db } = fakeDb({
      availabilityBlocks: [{ ...baseBlock, id: "blk-channel", targetKind: "channel" }],
    });
    const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db,
    });
    expect(snapshot.config.availabilityBlocks[0]).toMatchObject({
      channels: ["online", "phone", "waitlist"],
    });
  });

  it("throws when the venue is not visible", async () => {
    const { db } = fakeDb();
    (db.venue.findUnique as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    await expect(
      loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, { db })
    ).rejects.toThrow(/not found/);
  });

  it("reads the rows, not the legacy column, once a default weekly schedule exists", async () => {
    const { db } = fakeDb({ venue: { operatingHours: LEGACY_WEEK } });
    const { snapshot, source } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db }
    );
    expect(source).toBe("rows");
    expect(snapshot.config.weeklySchedules.map((s) => s.id)).toEqual(["ws1"]);
  });

  describe("venue the backfill has not reached (no default weekly schedule row)", () => {
    it("builds the config in memory from the legacy operatingHours", async () => {
      const { db } = fakeDb(unmigrated(LEGACY_WEEK));
      const { snapshot, source, warnings } = await loadAvailabilitySnapshot(
        "v1",
        "2026-11-05",
        "2026-11-08",
        now,
        { db }
      );
      expect(source).toBe("legacy");
      expect(warnings).toEqual([]);
      expect(snapshot.config.weeklySchedules.filter((s) => s.isDefault)).toHaveLength(1);
      // Thursday 17:00-22:00 at the venue's 30-minute interval, last seating 20:30.
      const thursday = listSlotsV2(snapshot, "2026-11-05", 2, "online", now);
      expect(thursday.map((s) => s.minute)).toEqual([
        1020, 1050, 1080, 1110, 1140, 1170, 1200, 1230,
      ]);
      // Sunday is closed in the legacy column.
      expect(listSlotsV2(snapshot, "2026-11-08", 2, "online", now)).toEqual([]);
    });

    it("still applies availability blocks on top of the legacy-derived week", async () => {
      const { db } = fakeDb({
        ...unmigrated(LEGACY_WEEK),
        availabilityBlocks: [{ ...baseBlock, id: "blk-closed", endsOn: d("2026-11-05") }],
      });
      const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-06", now, {
        db,
      });
      expect(listSlotsV2(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
      expect(listSlotsV2(snapshot, "2026-11-06", 2, "online", now).length).toBeGreaterThan(0);
    });

    it("closes only an unreadable or implausible day, one warning each, as legacy did", async () => {
      const { db } = fakeDb(
        unmigrated({
          monday: { open: "", close: "22:00" }, // a cleared time input
          tuesday: { open: "09:00", close: "08:00" }, // 23 hours past midnight
          wednesday: { open: "17:00:00", close: "22:00:00" },
          thursday: { open: "17:00", close: "22:00" },
        })
      );
      const logger = { warn: vi.fn() };
      const { snapshot, source, warnings } = await loadAvailabilitySnapshot(
        "v1",
        "2026-11-02",
        "2026-11-05",
        now,
        { db, logger }
      );
      expect(source).toBe("legacy");
      expect(warnings).toEqual([
        expect.objectContaining({ table: "venues", reason: expect.stringContaining("monday") }),
        expect.objectContaining({ table: "venues", reason: expect.stringContaining("tuesday") }),
      ]);
      expect(logger.warn).toHaveBeenCalledTimes(2);
      expect(listSlotsV2(snapshot, "2026-11-02", 2, "online", now)).toEqual([]); // Monday
      expect(listSlotsV2(snapshot, "2026-11-03", 2, "online", now)).toEqual([]); // Tuesday
      const wednesday = listSlotsV2(snapshot, "2026-11-04", 2, "online", now);
      const thursday = listSlotsV2(snapshot, "2026-11-05", 2, "online", now);
      expect(wednesday.map((s) => s.minute)).toEqual(thursday.map((s) => s.minute));
      expect(thursday.length).toBeGreaterThan(0);
    });

    it("coerces settings the legacy loop read anyway, one warning each", async () => {
      const { db } = fakeDb({
        ...unmigrated({ thursday: { open: "17:00", close: "19:00" } }),
        venue: {
          operatingHours: { thursday: { open: "17:00", close: "19:00" } },
          settings: { slotIntervalMinutes: 7.5, lastSeatingBuffer: -15 },
        },
      });
      const logger = { warn: vi.fn() };
      const { snapshot, source, warnings } = await loadAvailabilitySnapshot(
        "v1",
        "2026-11-05",
        "2026-11-05",
        now,
        { db, logger }
      );
      expect(source).toBe("legacy");
      expect(warnings.map((w) => w.reason)).toEqual([
        expect.stringContaining("slotIntervalMinutes 7.5 read as 15"),
        expect.stringContaining("lastSeatingBuffer -15 read as 0"),
      ]);
      expect(logger.warn).toHaveBeenCalledTimes(2);
      expect(listSlotsV2(snapshot, "2026-11-05", 2, "online", now).map((s) => s.minute)).toEqual([
        1020, 1035, 1050, 1065, 1080, 1095, 1110, 1125,
      ]);
    });

    it("is closed, with a warning, when the legacy shape is unrecognised", async () => {
      const { db } = fakeDb(unmigrated({ version: 9, weekly: {} }));
      const logger = { warn: vi.fn() };
      const { snapshot, source, unconfigured, warnings } = await loadAvailabilitySnapshot(
        "v1",
        "2026-11-05",
        "2026-11-05",
        now,
        { db, logger }
      );
      expect(source).toBe("none");
      expect(unconfigured).toBe(false);
      expect(warnings).toEqual([
        expect.objectContaining({
          table: "venues",
          id: "v1",
          reason: expect.stringContaining("unknown_version"),
        }),
      ]);
      expect(logger.warn).toHaveBeenCalledOnce();
      expect(listSlotsV2(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
    });

    it("is closed without a warning when nothing is configured at all", async () => {
      const { db } = fakeDb(unmigrated(null));
      const { snapshot, source, unconfigured, warnings } = await loadAvailabilitySnapshot(
        "v1",
        "2026-11-05",
        "2026-11-05",
        now,
        { db }
      );
      expect(source).toBe("none");
      expect(unconfigured).toBe(true);
      expect(warnings).toEqual([]);
      expect(listSlotsV2(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
    });
  });

  it("returns the venue's full settings for callers that need more than the engine reads", async () => {
    const { db } = fakeDb({ venue: { settings: { phone: "555-0100", minAdvanceBooking: 2 } } });
    const { venueSettings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db }
    );
    expect(venueSettings).toEqual({ phone: "555-0100", minAdvanceBooking: 2 });
  });
});

describe("section blocks (ADR-032 / ADR-041)", () => {
  const now = new Date("2026-11-01T12:00:00Z");
  /** A section block row, read with the tables its section holds at read time. */
  const sectionBlock = (tableIds: string[], extra: Record<string, unknown> = {}) => ({
    ...baseBlock,
    id: "blk-bar",
    targetKind: "section",
    sectionId: "sec-bar",
    section: { tables: tableIds.map((id) => ({ id })) },
    endsOn: d("2026-11-05"),
    tables: [],
    ...extra,
  });
  const load = (availabilityBlocks: unknown[]) =>
    loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-06", now, {
      db: fakeDb({ availabilityBlocks }).db,
    });

  it("expands a section block to the section's tables as they are now", async () => {
    const { snapshot } = await load([sectionBlock(["t1"])]);
    expect(snapshot.config.availabilityBlocks).toEqual([
      expect.objectContaining({ id: "blk-bar", sectionId: "sec-bar", tableIds: ["t1"] }),
    ]);
  });

  it("blocks a table moved into the section and frees one moved out", async () => {
    const inSection = await load([sectionBlock(["t1"])]);
    // The only table is in the closed section: nothing is bookable that day...
    const blocked = listSlotsV2(inSection.snapshot, "2026-11-05", 2, "online", now);
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.every((slot) => !slot.available && slot.reason === "no_table")).toBe(true);

    const movedOut = await load([sectionBlock([])]);
    // ...and the same block, with the table out of the section, books again.
    expect(movedOut.snapshot.config.availabilityBlocks).toEqual([
      expect.objectContaining({ id: "blk-bar", tableIds: [] }),
    ]);
    const open = listSlotsV2(movedOut.snapshot, "2026-11-05", 2, "online", now);
    expect(open.some((slot) => slot.available)).toBe(true);
  });

  it("ignores the join rows of a section block: membership decides", async () => {
    const { snapshot } = await load([sectionBlock(["t1"], { tables: [{ tableId: "stale" }] })]);
    expect(snapshot.config.availabilityBlocks[0]).toMatchObject({ tableIds: ["t1"] });
  });

  it("leaves a plain table block on its join rows", async () => {
    const { snapshot } = await load([
      sectionBlock(["t9"], {
        id: "blk-plain",
        targetKind: "table",
        sectionId: null,
        tables: [{ tableId: "t1" }],
      }),
    ]);
    expect(snapshot.config.availabilityBlocks[0]).toMatchObject({
      id: "blk-plain",
      targetKind: "table",
      tableIds: ["t1"],
    });
    expect(snapshot.config.availabilityBlocks[0]).not.toHaveProperty("sectionId", "sec-bar");
  });
});
