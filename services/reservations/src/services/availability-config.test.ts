import { describe, expect, it, vi } from "vitest";
import { CONFLICT_CHANGES_MAX } from "@mbe/types";
import type { AvailabilityConfigV2, PutAvailabilityConfigV2Body } from "@mbe/types";
import { storeClientOf } from "../test/store-client.js";
import {
  affectedRangeV2,
  configSavedDetailV2,
  diffConfigV2,
  inverseOfV2,
  settleDraftV2,
} from "./availability-config-plan-v2.js";

vi.mock("./database.js", () => ({ prisma: {} }));

const { getAvailabilityConfig, saveAvailabilityConfig, previewAvailabilityConfig } =
  await import("./availability-config.js");

const NOW = new Date("2026-10-25T19:00:00.000Z");
const TZ = "America/Los_Angeles";

const CONFIG: AvailabilityConfigV2 = {
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws-1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "ws-1",
    venueServiceId: "vs-dinner",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1260,
    closesAt: 1320,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const EMPTY_CONFIG: AvailabilityConfigV2 = {
  venueServices: [],
  weeklySchedules: [],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const body = (
  changes: Partial<PutAvailabilityConfigV2Body["changes"]>,
  expectedVersion = 3
): PutAvailabilityConfigV2Body => ({
  expectedVersion,
  changes: { upsert: {}, remove: {}, ...changes },
});

const CLOSE_NOV_6 = body({
  upsert: {
    availabilityBlocks: [
      {
        id: "blk-c",
        targetKind: "venue",
        startsOn: "2026-11-06",
        endsOn: "2026-11-06",
        repeatWeekdays: [],
        excludedDates: [],
        window: null,
        source: "manual",
      },
    ],
  },
});

// Fri 2026-11-06 19:00 Pacific.
const BOOKING = {
  id: "res-1",
  tableId: null,
  startTime: new Date("2026-11-07T03:00:00.000Z"),
  partySize: 4,
};

const emptyRows = () => ({
  venueService: { findMany: vi.fn(async () => []) },
  weeklySchedule: { findMany: vi.fn(async () => []) },
  weeklyScheduleService: { findMany: vi.fn(async () => []) },
  dateException: { findMany: vi.fn(async () => []) },
  availabilityBlock: { findMany: vi.fn(async () => []) },
  availabilityBlockTable: {
    createMany: vi.fn(async () => ({})),
    deleteMany: vi.fn(async () => ({})),
  },
});

describe("V2 config planning helpers", () => {
  it("reports validation issues from settleDraftV2", () => {
    const { issues } = settleDraftV2({
      config: CONFIG,
      changes: {
        upsert: {
          weeklyScheduleServices: [{ ...CONFIG.weeklyScheduleServices[0]!, lastSeatingAt: 1400 }],
        },
        remove: {},
      },
      tableIds: new Set(),
      now: NOW,
    });

    expect(issues).toEqual([
      expect.objectContaining({ path: "weeklyScheduleServices[0].lastSeatingAt" }),
    ]);
  });

  it("diffs, inverts, and computes affected range for a block creation", () => {
    const { next } = settleDraftV2({
      config: CONFIG,
      changes: CLOSE_NOV_6.changes,
      tableIds: new Set(),
      now: NOW,
    });
    const diff = diffConfigV2(CONFIG, next);
    const inverse = inverseOfV2(CONFIG, diff, null);
    const range = affectedRangeV2(CONFIG, diff, "2026-10-25");

    expect(diff.create.availabilityBlocks.map((b) => b.id)).toEqual(["blk-c"]);
    expect(inverse.version).toBe(2);
    expect(inverse.remove.availabilityBlocks).toEqual(["blk-c"]);
    expect(range).toEqual({ from: "2026-11-06", to: "2026-11-06" });
  });

  it("records regular_week_changed for Friday alone", () => {
    const updatedFriday = { ...CONFIG.weeklyScheduleServices[5]!, closesAt: 1380 };
    const { next } = settleDraftV2({
      config: CONFIG,
      changes: { upsert: { weeklyScheduleServices: [updatedFriday] }, remove: {} },
      tableIds: new Set(),
      now: NOW,
    });
    const diff = diffConfigV2(CONFIG, next);
    const detail = configSavedDetailV2(diff, CONFIG, next, "2026-10-25");

    expect(detail).toMatchObject({
      code: "regular_week_changed",
      startsOn: "2026-10-25",
      weekdays: [5],
    });
  });

  it("diffs a legacy-derived config as creates when stored config is empty", () => {
    const diff = diffConfigV2(EMPTY_CONFIG, CONFIG);
    expect(diff.create.weeklySchedules.map((s) => s.id)).toEqual(["ws-1"]);
  });
});

describe("saveAvailabilityConfig (V2)", () => {
  it("answers a stale version with the change that won", async () => {
    const winner = {
      id: "chg-9",
      actorId: "auth0|ana",
      at: new Date("2026-10-25T18:42:00.000Z"),
      kind: "config",
      summary: "Availability updated: 1 added, 0 changed, 0 removed",
    };
    const reads: string[] = [];
    const client = storeClientOf({
      venue: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        findUnique: vi.fn(async () => {
          reads.push("version");
          return { id: "venue-1", availabilityVersion: 6 };
        }),
      },
      availabilityChange: {
        findMany: vi.fn(async () => []),
        findFirst: vi.fn(async () => {
          reads.push("winner");
          return winner;
        }),
      },
    });

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: body({}, 2), now: NOW },
      client
    );

    expect(reads).toEqual(["version", "winner"]);
    expect(outcome).toEqual({
      kind: "version_conflict",
      currentVersion: 6,
      winningChange: { ...winner, at: "2026-10-25T18:42:00.000Z" },
      changesSince: { total: 4, changes: [] },
    });
  });

  it("hands the winner's code and data to the client, and omits them for a row without any", async () => {
    const detail = { code: "config_saved", added: 1, changed: 0, removed: 0 };
    const at = new Date("2026-10-25T18:42:00.000Z");
    const row = (id: string, summaryDetail: unknown) => ({
      id,
      actorId: "auth0|ana",
      at,
      kind: "config",
      summary: "Availability updated: 1 added, 0 changed, 0 removed",
      summaryDetail,
    });
    const client = storeClientOf({
      venue: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        findUnique: vi.fn(async () => ({ id: "venue-1", availabilityVersion: 6 })),
      },
      availabilityChange: {
        findMany: vi.fn(async () => [row("B", detail), row("A", null), row("C", { junk: 1 })]),
        findFirst: vi.fn(),
      },
    });

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: body({}, 3), now: NOW },
      client
    );

    const changes = (outcome as { changesSince: { changes: Record<string, unknown>[] } })
      .changesSince.changes;
    expect(changes[0]).toMatchObject({ id: "B", detail });
    expect(changes[1]).not.toHaveProperty("detail");
    expect(changes[2]).not.toHaveProperty("detail");
    expect(changes[0]).not.toHaveProperty("summaryDetail");
  });

  it("names every change since the draft's version, newest first", async () => {
    const row = (id: string, version: number, minute: number) => ({
      id,
      actorId: `auth0|${id}`,
      at: new Date(Date.UTC(2026, 9, 25, 18, minute)),
      kind: "config",
      summary: `change ${id}`,
      version,
    });
    const findMany = vi.fn(async () => [row("B", 6, 2), row("A", 5, 1)]);
    const client = storeClientOf({
      venue: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        findUnique: vi.fn(async () => ({ id: "venue-1", availabilityVersion: 6 })),
      },
      availabilityChange: { findMany, findFirst: vi.fn(async () => null) },
    });

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|manager", body: body({}, 4), now: NOW },
      client
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { venueId: "venue-1", version: { gt: 4 } },
        orderBy: { version: "desc" },
        take: CONFLICT_CHANGES_MAX,
      })
    );
    expect(outcome).toMatchObject({
      kind: "version_conflict",
      currentVersion: 6,
      winningChange: { id: "B", at: "2026-10-25T18:02:00.000Z" },
      changesSince: {
        total: 2,
        changes: [
          { id: "B", at: "2026-10-25T18:02:00.000Z" },
          { id: "A", at: "2026-10-25T18:01:00.000Z" },
        ],
      },
    });
  });

  it("counts the changes it does not name for a draft many versions behind", async () => {
    const newest = Array.from({ length: CONFLICT_CHANGES_MAX }, (_, i) => ({
      id: `c${200 - i}`,
      actorId: "auth0|ana",
      at: new Date("2026-10-25T18:00:00.000Z"),
      kind: "config",
      summary: "s",
      version: 200 - i,
    }));
    const client = storeClientOf({
      venue: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        findUnique: vi.fn(async () => ({ id: "venue-1", availabilityVersion: 200 })),
      },
      availabilityChange: { findMany: vi.fn(async () => newest), findFirst: vi.fn() },
    });

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|manager", body: body({}, 1), now: NOW },
      client
    );

    expect(outcome).toMatchObject({ changesSince: { total: 199 } });
    expect(outcome.kind === "version_conflict" && outcome.changesSince?.changes).toHaveLength(
      CONFLICT_CHANGES_MAX
    );
  });

  it("picks the winner by the version it produced, not by when it was stamped", async () => {
    const reopen = {
      id: "reopen",
      actorId: "auth0|ana",
      at: new Date("2026-10-25T18:00:00.000Z"),
      kind: "reopen",
      summary: "Closure reopened (2026-11-01)",
      version: 6,
    };
    const save = { ...reopen, id: "save", kind: "config", version: 5, summary: "s" };
    save.at = new Date("2026-10-25T18:00:00.500Z");
    const client = storeClientOf({
      venue: {
        updateMany: vi.fn(async () => ({ count: 0 })),
        findUnique: vi.fn(async () => ({ id: "venue-1", availabilityVersion: 6 })),
      },
      availabilityChange: {
        findMany: vi.fn(async () => [reopen, save]),
        findFirst: vi.fn(),
      },
    });

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|manager", body: body({}, 4), now: NOW },
      client
    );

    expect(outcome).toMatchObject({
      winningChange: { id: "reopen" },
      changesSince: { changes: [{ id: "reopen" }, { id: "save" }] },
    });
  });

  function savingTx(rows: Record<string, object> = {}) {
    const empty = emptyRows();
    const created = () => vi.fn(async () => ({}));
    return {
      ...empty,
      venueService: { ...empty.venueService, create: created(), update: created() },
      weeklySchedule: { ...empty.weeklySchedule, create: created(), update: created() },
      weeklyScheduleService: {
        ...empty.weeklyScheduleService,
        create: created(),
        update: created(),
        deleteMany: created(),
      },
      dateException: {
        ...empty.dateException,
        create: created(),
        update: created(),
        updateMany: created(),
      },
      availabilityBlock: {
        ...empty.availabilityBlock,
        create: created(),
        update: created(),
        updateMany: created(),
      },
      venue: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({
          ianaTimezone: TZ,
          settings: {},
          operatingHours: null,
          availabilityVersion: 4,
        })),
        update: vi.fn(async () => ({})),
      },
      reservation: { findMany: vi.fn(async () => []) },
      table: { findMany: vi.fn(async () => []) },
      floorPlanSection: { findMany: vi.fn(async () => []) },
      availabilityChange: { create: vi.fn(async () => ({ id: "chg-10" })) },
      ...rows,
    };
  }

  const WHOLE_WEEK = body(
    {
      upsert: {
        venueServices: CONFIG.venueServices,
        weeklySchedules: CONFIG.weeklySchedules,
        weeklyScheduleServices: CONFIG.weeklyScheduleServices,
        dateExceptions: [],
        availabilityBlocks: [],
      },
    },
    3
  );

  it("snapshots the actor's name on the audit row, and null when none is given", async () => {
    const named = savingTx();
    await saveAvailabilityConfig(
      {
        venueId: "venue-1",
        actorId: "auth0|ben",
        actorName: "Ben Ito",
        body: WHOLE_WEEK,
        now: NOW,
      },
      storeClientOf(named)
    );
    expect(named.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ actorName: "Ben Ito" }) })
    );

    const anonymous = savingTx();
    await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: WHOLE_WEEK, now: NOW },
      storeClientOf(anonymous)
    );
    expect(anonymous.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ actorName: null }) })
    );
  });

  it("records the version a save produced on its audit row", async () => {
    const tx = savingTx();
    await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: WHOLE_WEEK, now: NOW },
      storeClientOf(tx)
    );
    expect(tx.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ version: 4 }) })
    );
  });

  it("records the change's stable code and data beside its English summary", async () => {
    const tx = savingTx();
    await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: WHOLE_WEEK, now: NOW },
      storeClientOf(tx)
    );
    const data = (tx.availabilityChange.create.mock.calls[0] as unknown as [{ data: unknown }])[0]
      .data;
    expect(data).toMatchObject({
      summary: expect.stringMatching(
        /^Regular week changed on .+ from \d{4}-\d{2}-\d{2}: \d+ added, \d+ changed, \d+ removed$/
      ),
      summaryDetail: { code: "regular_week_changed", added: expect.any(Number) },
    });
  });

  it("commits rows, the audit row (version = 2 inverse) and the legacy projection together", async () => {
    const tx = savingTx();

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: WHOLE_WEEK, now: NOW },
      storeClientOf(tx)
    );

    expect(outcome).toEqual({ kind: "saved", version: 4, changeId: "chg-10" });
    expect(tx.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venueId: "venue-1",
          actorId: "auth0|ben",
          kind: "config",
          inverse: expect.objectContaining({ version: 2 }),
        }),
      })
    );
    expect(tx.venue.update).toHaveBeenCalledWith({
      where: { id: "venue-1" },
      data: {
        operatingHours: expect.objectContaining({ friday: { open: "17:00", close: "22:00" } }),
      },
    });
  });

  it("answers an id another row already holds with 422 id_taken, not a 500", async () => {
    const taken = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: { modelName: "WeeklySchedule", target: ["id"] },
    });
    const empty = emptyRows();
    const tx = savingTx({
      weeklySchedule: { ...empty.weeklySchedule, create: vi.fn(async () => Promise.reject(taken)) },
    });

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: WHOLE_WEEK, now: NOW },
      storeClientOf(tx)
    );

    expect(outcome).toEqual({
      kind: "invalid",
      issues: [expect.objectContaining({ path: "weeklySchedules[0].id", code: "id_taken" })],
    });
    expect(tx.availabilityChange.create).not.toHaveBeenCalled();
  });

  it("lets a non-unique database error through", async () => {
    const empty = emptyRows();
    const tx = savingTx({
      weeklySchedule: {
        ...empty.weeklySchedule,
        create: vi.fn(async () => Promise.reject(new Error("connection reset"))),
      },
    });

    await expect(
      saveAvailabilityConfig(
        { venueId: "venue-1", actorId: "auth0|ben", body: WHOLE_WEEK, now: NOW },
        storeClientOf(tx)
      )
    ).rejects.toThrow("connection reset");
  });

  it("rolls back and reports invalid config", async () => {
    const create = vi.fn();
    const client = storeClientOf({
      ...emptyRows(),
      venue: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({
          ianaTimezone: TZ,
          settings: {},
          operatingHours: null,
          availabilityVersion: 1,
        })),
      },
      reservation: { findMany: vi.fn(async () => []) },
      table: { findMany: vi.fn(async () => []) },
      floorPlanSection: { findMany: vi.fn(async () => []) },
      availabilityChange: { create },
    });

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: body({}, 0), now: NOW },
      client
    );

    expect(outcome).toEqual({
      kind: "invalid",
      issues: [expect.objectContaining({ code: "no_default_schedule" })],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("scans from yesterday's service day so a running past-midnight service is checked", async () => {
    const findMany = vi.fn(async () => []);
    const client = storeClientOf({
      ...emptyRows(),
      venue: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({
          ianaTimezone: TZ,
          settings: {},
          operatingHours: null,
          availabilityVersion: 1,
        })),
      },
      reservation: { findMany },
      table: { findMany: vi.fn(async () => []) },
      floorPlanSection: { findMany: vi.fn(async () => []) },
      availabilityChange: { create: vi.fn() },
    });
    const late = new Date("2026-11-07T08:10:00.000Z");

    await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: body({}, 0), now: late },
      client
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          date: { gte: new Date("2026-11-06T00:00:00.000Z") },
          OR: [
            { startTime: { gte: late } },
            {
              status: { in: ["PENDING", "CONFIRMED"] },
              startTime: { gte: new Date("2026-11-07T07:40:00.000Z") },
              endTime: { gt: late },
            },
          ],
        }),
        select: expect.objectContaining({ guestName: true, date: true }),
      })
    );
  });
});

describe("getAvailabilityConfig (V2)", () => {
  it("serves a venue with no rows its legacy-derived config at version 0", async () => {
    const client = storeClientOf({
      ...emptyRows(),
      venue: {
        findUnique: vi.fn(async () => ({
          ianaTimezone: TZ,
          settings: {},
          operatingHours: { friday: { open: "17:00", close: "22:00" } },
          availabilityVersion: 0,
        })),
      },
    });

    const first = await getAvailabilityConfig("venue-1", NOW, client);
    const second = await getAvailabilityConfig("venue-1", NOW, client);

    expect(first).toMatchObject({ source: "legacy", version: 0 });
    expect(first?.config.weeklySchedules).toHaveLength(1);
    expect(second?.config).toEqual(first?.config);
  });
});

describe("getAvailabilityConfig: the migrated flag", () => {
  const backfilled = (changes: number) =>
    storeClientOf({
      venueService: {
        findMany: vi.fn(async () => [
          { id: "vs-dinner", name: "Dinner", position: 0, archivedAt: null },
        ]),
      },
      weeklySchedule: {
        findMany: vi.fn(async () => [
          { id: "ws-1", name: "Regular", isDefault: true, archivedAt: null },
        ]),
      },
      weeklyScheduleService: {
        findMany: vi.fn(async () =>
          [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            id: `wss-${weekday}`,
            weeklyScheduleId: "ws-1",
            venueServiceId: "vs-dinner",
            weekday,
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1320,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
            rules: {},
          }))
        ),
      },
      dateException: { findMany: vi.fn(async () => []) },
      availabilityBlock: { findMany: vi.fn(async () => []) },
      availabilityChange: { findFirst: vi.fn(async () => (changes > 0 ? { id: "chg-1" } : null)) },
      venue: {
        findUnique: vi.fn(async () => ({
          ianaTimezone: TZ,
          settings: {},
          operatingHours: { friday: { open: "17:00", close: "22:00" } },
          availabilityVersion: 0,
        })),
      },
    });

  it("flags a venue on rows that nobody has saved yet, so F11 can tell it was carried over", async () => {
    const state = await getAvailabilityConfig("venue-1", NOW, backfilled(0));
    expect(state).toMatchObject({ source: "rows", migrated: true });
  });

  it("drops the flag once anyone has saved", async () => {
    const state = await getAvailabilityConfig("venue-1", NOW, backfilled(1));
    expect(state?.source).toBe("rows");
    expect(state).not.toHaveProperty("migrated");
  });
});

const UNREADABLE_HOURS = {
  monday: { open: "25:00", close: "22:00" },
  friday: { open: "17:00", close: "22:00" },
};

const venueWith = (operatingHours: unknown) => ({
  updateMany: vi.fn(async () => ({ count: 1 })),
  findUnique: vi.fn(async () => ({
    ianaTimezone: TZ,
    settings: {},
    operatingHours,
    availabilityVersion: 0,
  })),
  update: vi.fn(async () => ({})),
});

describe("a venue whose legacy hours the strict reader rejects", () => {
  it("reads leniently, as guests see it, with the closed day noted", async () => {
    const client = storeClientOf({ ...emptyRows(), venue: venueWith(UNREADABLE_HOURS) });

    const state = await getAvailabilityConfig("venue-1", NOW, client);

    expect(state).toMatchObject({
      source: "legacy",
      legacyNotes: { unreadableDays: [expect.stringContaining("monday")] },
    });
    expect(state?.config.weeklyScheduleServices.length).toBeGreaterThan(0);
  });

  it("does not silently strand or overwrite: closing Friday's booking is a 409", async () => {
    const venue = venueWith(UNREADABLE_HOURS);
    const change = { create: vi.fn() };
    const scheduleCreate = vi.fn();
    const empty = emptyRows();
    const client = storeClientOf({
      ...empty,
      weeklySchedule: { ...empty.weeklySchedule, create: scheduleCreate },
      venue,
      reservation: { findMany: vi.fn(async () => [BOOKING]) },
      table: { findMany: vi.fn(async () => []) },
      floorPlanSection: { findMany: vi.fn(async () => []) },
      availabilityChange: change,
    });
    const read = await getAvailabilityConfig(
      "venue-1",
      NOW,
      storeClientOf({ ...emptyRows(), venue: venueWith(UNREADABLE_HOURS) })
    );
    const closeEveryDay = body(
      { remove: { weeklyScheduleServices: read!.config.weeklyScheduleServices.map((s) => s.id) } },
      0
    );

    const outcome = await saveAvailabilityConfig(
      { venueId: "venue-1", actorId: "auth0|ben", body: closeEveryDay, now: NOW },
      client
    );

    expect(outcome).toMatchObject({
      kind: "stranded",
      reservations: [expect.objectContaining({ id: "res-1" })],
    });
    expect(venue.update).not.toHaveBeenCalled();
    expect(scheduleCreate).not.toHaveBeenCalled();
    expect(change.create).not.toHaveBeenCalled();
  });

  it("keeps a venue with no hours at all as empty", async () => {
    const client = storeClientOf({ ...emptyRows(), venue: venueWith(null) });
    expect(await getAvailabilityConfig("venue-1", NOW, client)).toMatchObject({ source: "empty" });
  });

  it("reports hours not even the lenient reader can read as unreadable", async () => {
    const client = storeClientOf({ ...emptyRows(), venue: venueWith({ version: 99 }) });
    expect(await getAvailabilityConfig("venue-1", NOW, client)).toMatchObject({
      source: "unreadable",
      legacyProblem: { reason: "unknown_version" },
    });
  });
});

describe("previewAvailabilityConfig (V2)", () => {
  const PREVIEW_BODY = {
    draft: {
      changes: {
        upsert: {
          venueServices: CONFIG.venueServices,
          weeklySchedules: CONFIG.weeklySchedules,
          weeklyScheduleServices: CONFIG.weeklyScheduleServices,
          dateExceptions: [],
          availabilityBlocks: [],
        },
        remove: {},
      },
    },
    scope: { from: "2026-11-01" },
    focusDate: "2026-11-02",
    strandedOffset: 0,
    compareWith: "saved" as const,
    partySize: 2,
  };

  const previewTx = (venue: object | null, reservations: () => Promise<unknown[]>) => ({
    ...emptyRows(),
    venue: { findUnique: vi.fn(async () => venue) },
    reservation: { findMany: vi.fn(reservations) },
    table: { findMany: vi.fn(async () => []) },
    floorPlanSection: { findMany: vi.fn(async () => []) },
  });

  it("answers an unknown venue as not found", async () => {
    const outcome = await previewAvailabilityConfig(
      { venueId: "venue-1", body: PREVIEW_BODY, now: NOW },
      storeClientOf(previewTx(null, async () => []))
    );
    expect(outcome).toEqual({ kind: "not_found" });
  });

  it("previews the draft at the stored version, writing nothing", async () => {
    const venue = { ianaTimezone: TZ, settings: {}, operatingHours: null, availabilityVersion: 4 };
    const outcome = await previewAvailabilityConfig(
      { venueId: "venue-1", body: PREVIEW_BODY, now: NOW },
      storeClientOf(previewTx(venue, async () => []))
    );
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.result.version).toBe(4);
    expect(outcome.result.days).toHaveLength(30);
    expect(outcome.result.days[0]?.added.length).toBeGreaterThan(0);
  });

  const previewWithBlockOn = async (tableId: string, partySize = 2) => {
    const venue = { ianaTimezone: TZ, settings: {}, operatingHours: null, availabilityVersion: 4 };
    const size = { capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 1 };
    const tables = [
      { id: "t-inside", name: "Inside", ...size, onActivePlan: true },
      { id: "t-patio", name: "Patio", ...size, maxCovers: 8, capacity: 8, onActivePlan: false },
    ];
    const block = {
      id: "blk-1",
      targetKind: "table",
      venueServiceId: null,
      channels: [],
      sectionId: null,
      startsOn: new Date("2026-11-02T00:00:00.000Z"),
      endsOn: new Date("2026-11-03T00:00:00.000Z"),
      repeatWeekdays: [],
      excludedDates: [],
      window: { version: 1, from: 1080, to: 1200 },
      source: "manual",
      guestMessage: null,
      staffNote: null,
      expiresAt: null,
      deletedAt: null,
      tables: [{ tableId }],
    };
    const tx = {
      ...previewTx(venue, async () => []),
      availabilityBlock: { findMany: vi.fn(async () => [block]) },
      table: {
        findMany: vi.fn(async ({ where }: { where: { OR?: unknown } }) =>
          where.OR ? tables.filter((t) => t.onActivePlan) : tables
        ),
      },
    };
    return previewAvailabilityConfig(
      { venueId: "venue-1", body: { ...PREVIEW_BODY, partySize }, now: NOW },
      storeClientOf(tx)
    );
  };

  it("previews when a block names a table of a floor plan not in use (#14674)", async () => {
    expect(await previewWithBlockOn("t-patio")).toMatchObject({ kind: "ok" });
  });

  it("counts no open time for a table of a floor plan not in use (#14674)", async () => {
    // Only the patio table seats six.
    const outcome = await previewWithBlockOn("t-patio", 6);
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.result.days.flatMap((day) => day.added)).toEqual([]);
  });

  it("still refuses a block on a table the venue does not have (#14674)", async () => {
    expect(await previewWithBlockOn("t-elsewhere")).toMatchObject({
      kind: "invalid",
      issues: [{ code: "unknown_reference" }],
    });
  });
});
