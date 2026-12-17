import { describe, expect, it, vi } from "vitest";
import { listSlots, resolveDay } from "@mbe/availability";
import type { LoadSnapshotOptions } from "./availability-snapshot.js";
import { SNAPSHOT_QUERY_CONCURRENCY, loadAvailabilitySnapshot } from "./availability-snapshot.js";

vi.mock("./database.js", () => ({ prisma: {} }));

type Db = NonNullable<LoadSnapshotOptions["db"]>;

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const goodScheduleService = {
  id: "ss-ok",
  venueId: "v1",
  scheduleId: "sch1",
  venueServiceId: "vs1",
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1320,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
  rules: {},
};

const baseRule = {
  kind: "closure",
  targetKind: "venue",
  venueServiceId: null,
  bookingTypes: [],
  startsOn: d("2026-11-05"),
  endsOn: null,
  repeat: null,
  window: null,
  payload: {},
  useScheduleId: null,
  seriesId: null,
  guestMessage: null,
  staffNote: null,
  expiresAt: null,
  tables: [],
};

interface FakeRows {
  venue?: Record<string, unknown>;
  schedules?: unknown[];
  venueServices?: unknown[];
  scheduleServices?: unknown[];
  assignments?: unknown[];
  dateRules?: unknown[];
}

/** A venue the backfill has not reached: legacy hours only, no availability rows. */
const unmigrated = (operatingHours: unknown): FakeRows => ({
  venue: { operatingHours },
  schedules: [],
  venueServices: [],
  scheduleServices: [],
  assignments: [],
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
    schedule: delegate(
      "schedule",
      rows.schedules ?? [
        {
          id: "sch1",
          venueId: "v1",
          name: "Regular",
          kind: "regular",
          isRegular: true,
          archivedAt: null,
        },
      ]
    ),
    venueService: delegate(
      "venueService",
      rows.venueServices ?? [
        { id: "vs1", venueId: "v1", name: "Dinner", position: 0, archivedAt: null },
      ]
    ),
    scheduleService: delegate("scheduleService", rows.scheduleServices ?? [goodScheduleService]),
    scheduleAssignment: delegate(
      "scheduleAssignment",
      rows.assignments ?? [
        {
          id: "a1",
          venueId: "v1",
          scheduleId: "sch1",
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          startsOn: null,
          endsOn: null,
          precedence: 0,
        },
      ]
    ),
    dateRule: delegate("dateRule", rows.dateRules ?? []),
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

    // Fake timers (same pattern as services/agent/src/services/database.test.ts)
    // avoid a real multi-wave 5ms-per-query wait on every run without changing
    // what's under test: `peak` is tracked synchronously as each wrapped call
    // starts, independent of the clock.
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

  it("maps rows into a snapshot with version and engine settings", async () => {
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
    expect(snapshot.config.scheduleServices).toHaveLength(1);
    expect(snapshot.tables.map((t) => t.id)).toEqual(["t1"]);
  });

  it("reads the column's `{}` default as no rules, and keeps a service's pacing", async () => {
    const pacing = { version: 1, pacing: { covers: 8, windowMinutes: 30 } };
    const { db } = fakeDb({
      scheduleServices: [
        { ...goodScheduleService, id: "plain", rules: {} },
        { ...goodScheduleService, id: "paced", rules: pacing },
      ],
    });
    const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db,
    });
    const [plain, paced] = snapshot.config.scheduleServices;
    expect(plain).not.toHaveProperty("rules");
    expect(paced?.rules).toEqual(pacing);
  });

  it("keeps a service's bufferMinutes when the snapshot is read back", async () => {
    const rules = { version: 1, bufferMinutes: 20 };
    const { db } = fakeDb({ scheduleServices: [{ ...goodScheduleService, rules }] });
    const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db,
    });
    expect(snapshot.config.scheduleServices[0]?.rules).toEqual(rules);
  });

  it("loads a schedule service with an unknown seating version as closed, with a warning", async () => {
    const { db } = fakeDb({
      scheduleServices: [{ ...goodScheduleService, seating: { version: 2, interval: 15 } }],
    });
    const logger = { warn: vi.fn() };
    const { snapshot, warnings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db, logger }
    );
    expect(snapshot.config.scheduleServices).toEqual([]);
    expect(warnings).toEqual([
      expect.objectContaining({ table: "schedule_services", id: "ss-ok" }),
    ]);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(resolveDay(snapshot, "2026-11-05").services).toEqual([]);
    expect(listSlots(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
  });

  it("reads a stored row without the day-scope columns as no scope", async () => {
    const { db } = fakeDb();
    const { snapshot, warnings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db }
    );
    expect(warnings).toEqual([]);
    expect(snapshot.config.scheduleServices[0]).toMatchObject({
      weekdays: [],
      dayHours: { version: 1, sets: [] },
    });
  });

  it("drops a row with an unknown dayHours version with a warning and serves the rows left", async () => {
    const { db } = fakeDb({
      scheduleServices: [
        { ...goodScheduleService, id: "ss-bad", dayHours: { version: 2, sets: [] } },
        { ...goodScheduleService, id: "ss-fine", weekdays: [], dayHours: { version: 1, sets: [] } },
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
    expect(snapshot.config.scheduleServices.map((r) => r.id)).toEqual(["ss-fine"]);
    expect(warnings).toEqual([
      expect.objectContaining({ table: "schedule_services", id: "ss-bad" }),
    ]);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it("fails closed on a tonight rule with an unknown payload version", async () => {
    const { db } = fakeDb({
      dateRules: [
        {
          ...baseRule,
          id: "r-tonight",
          kind: "tonight",
          payload: { version: 9 },
          guestMessage: "Back soon",
          startsOn: d("2026-11-05"),
          endsOn: d("2026-11-05"),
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
    expect(snapshot.config.dateRules).toEqual([
      expect.objectContaining({
        kind: "closure",
        id: "r-tonight",
        targetKind: "venue",
        startsOn: "2026-11-05",
        endsOn: "2026-11-05",
        guestMessage: "Back soon",
      }),
    ]);
    expect(warnings).toEqual([expect.objectContaining({ table: "date_rules", id: "r-tonight" })]);
    expect(resolveDay(snapshot, "2026-11-05").services).toEqual([]);
  });

  it("reads a row stored with source pause as a closure with origin pause", async () => {
    const { db } = fakeDb({
      dateRules: [
        {
          ...baseRule,
          id: "r-pause",
          targetKind: "booking",
          bookingTypes: ["online"],
          source: "pause",
        },
        {
          ...baseRule,
          id: "r-manual",
          targetKind: "booking",
          bookingTypes: ["online"],
          source: "manual",
        },
      ],
    });
    const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db,
    });
    const byId = new Map(snapshot.config.dateRules.map((r) => [r.id, r]));
    expect(byId.get("r-pause")).toMatchObject({ origin: "pause" });
    expect(byId.get("r-manual")).not.toHaveProperty("origin");
  });

  it("treats a booking closure with no channels listed as closing every channel", async () => {
    const { db } = fakeDb({
      dateRules: [{ ...baseRule, id: "r-booking", targetKind: "booking" }],
    });
    const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, {
      db,
    });
    expect(snapshot.config.dateRules[0]).toMatchObject({
      bookingTypes: ["online", "phone", "waitlist"],
    });
  });

  it("expands empty booking types on a Tonight stop too", async () => {
    const { db } = fakeDb({
      dateRules: [
        {
          ...baseRule,
          id: "r-stop",
          kind: "tonight",
          targetKind: "booking",
          payload: { version: 1, stop: { from: 1140, to: 1200 } },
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
    expect(warnings).toEqual([]);
    expect(snapshot.config.dateRules[0]).toMatchObject({
      kind: "tonight",
      bookingTypes: ["online", "phone", "waitlist"],
    });
  });

  it("throws when the venue is not visible", async () => {
    const { db } = fakeDb();
    (db.venue.findUnique as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    await expect(
      loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-05", now, { db })
    ).rejects.toThrow(/not found/);
  });

  it("reads the rows, not the legacy column, once a regular schedule exists", async () => {
    const { db } = fakeDb({ venue: { operatingHours: LEGACY_WEEK } });
    const { snapshot, source } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      { db }
    );
    expect(source).toBe("rows");
    expect(snapshot.config.schedules.map((s) => s.id)).toEqual(["sch1"]);
  });

  describe("venue the backfill has not reached (no regular schedule row)", () => {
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
      expect(snapshot.config.schedules.filter((s) => s.isRegular)).toHaveLength(1);
      // Thursday 17:00-22:00 at the venue's 30-minute interval, last seating 20:30.
      const thursday = listSlots(snapshot, "2026-11-05", 2, "online", now);
      expect(thursday.map((s) => s.minute)).toEqual([
        1020, 1050, 1080, 1110, 1140, 1170, 1200, 1230,
      ]);
      // Sunday is closed in the legacy column.
      expect(listSlots(snapshot, "2026-11-08", 2, "online", now)).toEqual([]);
    });

    it("still applies date rule rows on top of the legacy-derived week", async () => {
      const { db } = fakeDb({
        ...unmigrated(LEGACY_WEEK),
        dateRules: [{ ...baseRule, id: "r-closed", endsOn: d("2026-11-05") }],
      });
      const { snapshot } = await loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-06", now, {
        db,
      });
      expect(listSlots(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
      expect(listSlots(snapshot, "2026-11-06", 2, "online", now).length).toBeGreaterThan(0);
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
      expect(listSlots(snapshot, "2026-11-02", 2, "online", now)).toEqual([]); // Monday
      expect(listSlots(snapshot, "2026-11-03", 2, "online", now)).toEqual([]); // Tuesday
      const wednesday = listSlots(snapshot, "2026-11-04", 2, "online", now);
      const thursday = listSlots(snapshot, "2026-11-05", 2, "online", now);
      expect(wednesday.map((s) => s.minute)).toEqual(thursday.map((s) => s.minute));
      expect(thursday.length).toBeGreaterThan(0);
    });

    it("coerces settings the legacy loop read anyway, one warning each", async () => {
      // 7.5: the legacy loop built invalid times (a 500); -15: it seated after closing.
      // Neither can be reproduced, so the interval is the default 15 and the buffer 0.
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
      // 17:00 to 18:45 every 15 minutes: never at or after the 19:00 close.
      expect(listSlots(snapshot, "2026-11-05", 2, "online", now).map((s) => s.minute)).toEqual([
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
      expect(listSlots(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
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
      expect(listSlots(snapshot, "2026-11-05", 2, "online", now)).toEqual([]);
    });
  });

  it("returns the venue's full settings for callers that need more than the engine reads", async () => {
    const { db } = fakeDb({ venue: { settings: { phone: "555-0100", minAdvanceBooking: 2 } } });
    const { venueSettings } = await loadAvailabilitySnapshot(
      "v1",
      "2026-11-05",
      "2026-11-05",
      now,
      {
        db,
      }
    );
    expect(venueSettings).toEqual({ phone: "555-0100", minAdvanceBooking: 2 });
  });
});

describe("section closures (ADR-032)", () => {
  const now = new Date("2026-11-01T12:00:00Z");
  /** A section closure row, read with the tables its section holds at read time. */
  const sectionRule = (tableIds: string[], extra: Record<string, unknown> = {}) => ({
    ...baseRule,
    id: "r-bar",
    targetKind: "tables",
    sectionId: "sec-bar",
    section: { tables: tableIds.map((id) => ({ id })) },
    endsOn: d("2026-11-05"),
    tables: [],
    ...extra,
  });
  const load = (dateRules: unknown[]) =>
    loadAvailabilitySnapshot("v1", "2026-11-05", "2026-11-06", now, {
      db: fakeDb({ dateRules }).db,
    });

  it("expands a section rule to the section's tables as they are now", async () => {
    const { snapshot } = await load([sectionRule(["t1"])]);
    expect(snapshot.config.dateRules).toEqual([
      expect.objectContaining({ id: "r-bar", sectionId: "sec-bar", tableIds: ["t1"] }),
    ]);
  });

  it("blocks a table moved into the section and frees one moved out", async () => {
    const inSection = await load([sectionRule(["t1"])]);
    // The only table is in the closed section: nothing is bookable that day...
    const blocked = listSlots(inSection.snapshot, "2026-11-05", 2, "online", now);
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.every((slot) => !slot.available && slot.reason === "no_table")).toBe(true);

    const movedOut = await load([sectionRule([])]);
    // ...and the same rule, with the table out of the section, books again.
    expect(movedOut.snapshot.config.dateRules).toEqual([
      expect.objectContaining({ id: "r-bar", tableIds: [] }),
    ]);
    const open = listSlots(movedOut.snapshot, "2026-11-05", 2, "online", now);
    expect(open.some((slot) => slot.available)).toBe(true);
  });

  it("ignores the join rows of a section rule: membership decides", async () => {
    const { snapshot } = await load([sectionRule(["t1"], { tables: [{ tableId: "stale" }] })]);
    expect(snapshot.config.dateRules[0]?.tableIds).toEqual(["t1"]);
  });

  it("leaves a plain tables rule on its join rows", async () => {
    const { snapshot } = await load([
      sectionRule(["t9"], { id: "r-plain", sectionId: null, tables: [{ tableId: "t1" }] }),
    ]);
    expect(snapshot.config.dateRules[0]).toMatchObject({ id: "r-plain", tableIds: ["t1"] });
    expect(snapshot.config.dateRules[0]).not.toHaveProperty("sectionId", "sec-bar");
  });
});
