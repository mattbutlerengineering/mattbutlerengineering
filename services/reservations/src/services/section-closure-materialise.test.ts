import { describe, expect, it, vi, type Mock } from "vitest";
import type { StoreDb } from "./availability-config.js";
import { availabilityStore, type Store } from "../test/availability-store.js";
import { materialiseSectionBlocks } from "./section-closure-materialise.js";

const NOW = new Date("2026-10-25T19:00:00.000Z"); // Sun Oct 25, noon in Los Angeles
const ACTOR = { actorId: "mgr-1", actorName: "Mia" };

/** A stored closure row, as the config read returns it. */
const stored = (id: string, sectionId: string | null, endsOn: string | null) => ({
  id,
  venueId: "v",
  kind: "closure",
  targetKind: "tables",
  bookingTypes: [],
  startsOn: new Date("2026-10-20T00:00:00.000Z"),
  endsOn: endsOn ? new Date(`${endsOn}T00:00:00.000Z`) : null,
  payload: {},
  deletedAt: null,
  venueServiceId: null,
  useScheduleId: null,
  expiresAt: null,
  repeat: null,
  window: null,
  seriesId: null,
  guestMessage: null,
  staffNote: null,
  sectionId,
  tables: [],
});

/** The store fake with sections "sec-a" (t-1, t-2) and "sec-b" (no tables) in the venue. */
function fake(store: Store) {
  const { tx, create } = availabilityStore(store);
  Object.assign(tx, {
    floorPlanSection: {
      findMany: vi.fn(async () => [
        { id: "sec-a", tables: [{ id: "t-1" }, { id: "t-2" }] },
        { id: "sec-b", tables: [] },
      ]),
    },
  });
  return {
    tx: tx as unknown as StoreDb,
    raw: tx["$executeRaw"] as Mock<() => Promise<number>>,
    create,
  };
}

const materialise = (tx: StoreDb, sectionIds: string[]) =>
  materialiseSectionBlocks(tx, { venueId: "v", sectionIds, now: NOW, actor: ACTOR });

describe("materialiseSectionClosures", () => {
  it("writes one History row and bumps once, for every closure it changes", async () => {
    const store: Store = {
      version: 4,
      dateRules: [stored("dr-bar", "sec-a", null), stored("dr-patio", "sec-a", "2026-12-01")],
      changes: [],
    };
    const { tx } = fake(store);

    expect(await materialise(tx, ["sec-a"])).toBe(2);

    expect(store.version).toBe(5);
    expect(store.dateRules.map((r) => r["sectionId"])).toEqual([null, null]);
    expect(store.changes).toEqual([EXPECTED_ROW]);
  });

  it("gives the closure a join row per table of the section", async () => {
    const store: Store = { version: 4, dateRules: [stored("dr-bar", "sec-a", null)], changes: [] };
    const { tx } = fake(store);
    await materialise(tx, ["sec-a"]);
    expect(tx.dateRuleTable.createMany).toHaveBeenCalledWith({
      data: [
        { dateRuleId: "dr-bar", tableId: "t-1", venueId: "v" },
        { dateRuleId: "dr-bar", tableId: "t-2", venueId: "v" },
      ],
    });
  });

  it("materialises a closure committed while it waited for the venue lock", async () => {
    const store: Store = { version: 4, dateRules: [], changes: [] };
    const { tx, raw } = fake(store);
    // The closure's own commit holds the venue row; it lands before this delete gets the lock.
    raw.mockImplementation(() => {
      store.dateRules = [stored("dr-late", "sec-a", null)];
      return Promise.resolve(0);
    });

    expect(await materialise(tx, ["sec-a"])).toBe(1);

    expect(store.dateRules.map((r) => r["sectionId"])).toEqual([null]);
    expect(store.changes).toHaveLength(1);
  });

  it("changes nothing, bumps nothing and writes no row when no live closure names the section", async () => {
    const store: Store = {
      version: 4,
      dateRules: [stored("dr-old", "sec-a", "2026-10-01"), stored("dr-other", "sec-b", null)],
      changes: [],
    };
    const { tx } = fake(store);

    expect(await materialise(tx, ["sec-a"])).toBe(0);

    expect(store).toEqual({
      version: 4,
      dateRules: [stored("dr-old", "sec-a", "2026-10-01"), stored("dr-other", "sec-b", null)],
      changes: [],
    });
  });

  it("does not touch the store at all for no sections", async () => {
    const store: Store = { version: 4, dateRules: [stored("dr", "sec-a", null)], changes: [] };
    const { tx, raw } = fake(store);
    expect(await materialise(tx, [])).toBe(0);
    expect(raw).not.toHaveBeenCalled();
    expect(store.version).toBe(4);
  });

  it("reads today in the venue's own zone: a closure ending yesterday there is left alone", async () => {
    // 02:00 UTC on 26 Oct is still 25 Oct in Los Angeles, so a closure ending 25 Oct is live.
    const store: Store = {
      version: 4,
      dateRules: [stored("dr-edge", "sec-a", "2026-10-25")],
      changes: [],
    };
    const { tx } = fake(store);
    const early = new Date("2026-10-26T02:00:00.000Z");
    expect(
      await materialiseSectionBlocks(tx, {
        venueId: "v",
        sectionIds: ["sec-a"],
        now: early,
        actor: ACTOR,
      })
    ).toBe(1);
  });
});

const NO_ROWS = {
  assignments: [],
  dateRules: [],
  scheduleServices: [],
  schedules: [],
  venueServices: [],
};

/** A closure as it was before: still naming its section. */
const restored = (id: string, endsOn: string | null) => ({
  id,
  kind: "closure",
  targetKind: "tables",
  bookingTypes: [],
  venueServiceId: null,
  tableIds: [],
  sectionId: "sec-a",
  startsOn: "2026-10-20",
  endsOn,
  repeat: null,
  window: null,
  seriesId: null,
  guestMessage: null,
  staffNote: null,
});

const EXPECTED_ROW = {
  venueId: "v",
  actorId: "mgr-1",
  actorName: "Mia",
  at: NOW,
  kind: "section_closure_materialised",
  summary: "Section deleted: 2 closures now close its tables",
  summaryDetail: { code: "section_closure_materialised" },
  // The earliest start, and no end: one of the two closures is open-ended.
  affectedFrom: new Date("2026-10-20T00:00:00.000Z"),
  affectedTo: null,
  // Not undoable (`availability-changes.ts` refuses the kind), but it still carries the exact
  // prior rows, as every audit row does.
  inverse: {
    version: 1,
    operatingHours: null,
    remove: NO_ROWS,
    restore: {
      ...NO_ROWS,
      dateRules: [restored("dr-bar", null), restored("dr-patio", "2026-12-01")],
    },
  },
  version: 5,
};

describe("materialiseSectionBlocks (ADR-041 Stage 4 V2)", () => {
  const storedBlock = (id: string, sectionId: string, endsOn: string | null) => ({
    id,
    venueId: "v",
    targetKind: "section",
    venueServiceId: null,
    channels: [],
    sectionId,
    startsOn: new Date("2026-10-20T00:00:00.000Z"),
    endsOn: endsOn ? new Date(`${endsOn}T00:00:00.000Z`) : null,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    guestMessage: null,
    staffNote: null,
    expiresAt: null,
    deletedAt: null,
    tables: [],
  });

  function fakeV2(blocks: Record<string, unknown>[]) {
    let version = 4;
    let currentBlocks = blocks;
    const blockTables: Array<{ blockId: string; tableId: string; venueId: string }> = [];
    const changes: Record<string, unknown>[] = [];
    const tx = {
      $executeRaw: vi.fn(async () => 1),
      venue: {
        findUnique: vi.fn(async () => ({
          ianaTimezone: "America/Los_Angeles",
          settings: {},
          operatingHours: null,
          availabilityVersion: version,
        })),
        update: vi.fn(async ({ data }: { data?: { availabilityVersion?: unknown } } = {}) => {
          if (data?.availabilityVersion) version += 1;
          return { availabilityVersion: version };
        }),
      },
      venueService: {
        findMany: vi.fn(async () => [
          { id: "vs-dinner", venueId: "v", name: "Dinner", position: 0, archivedAt: null },
        ]),
      },
      weeklySchedule: {
        findMany: vi.fn(async () => [
          { id: "ws-1", venueId: "v", name: "Regular", isDefault: true, archivedAt: null },
        ]),
      },
      weeklyScheduleService: {
        findMany: vi.fn(async () => [
          {
            id: "wss-0",
            venueId: "v",
            weeklyScheduleId: "ws-1",
            venueServiceId: "vs-dinner",
            weekday: 0,
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1380,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
            rules: {},
          },
        ]),
      },
      dateException: { findMany: vi.fn(async () => []) },
      availabilityBlock: {
        findMany: vi.fn(async () => currentBlocks),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            currentBlocks = currentBlocks.map((b) =>
              b["id"] === where.id ? { ...b, ...data } : b
            );
          }
        ),
      },
      availabilityBlockTable: {
        deleteMany: vi.fn(async () => ({})),
        createMany: vi.fn(
          async ({
            data,
          }: {
            data: Array<{ blockId: string; tableId: string; venueId: string }>;
          }) => {
            blockTables.push(...data);
          }
        ),
      },
      floorPlanSection: {
        findMany: vi.fn(async () => [
          { id: "sec-a", tables: [{ id: "t-1" }, { id: "t-2" }] },
          { id: "sec-b", tables: [] },
        ]),
      },
      table: { findMany: vi.fn(async () => [{ id: "t-1" }, { id: "t-2" }]) },
      reservation: { findMany: vi.fn(async () => []) },
      availabilityChange: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          changes.push(data);
          return { id: `chg-${changes.length}` };
        }),
      },
    };
    return {
      tx: tx as unknown as StoreDb,
      raw: tx.$executeRaw,
      getBlocks: () => currentBlocks,
      getVersion: () => version,
      blockTables,
      changes,
    };
  }

  it("converts live section blocks to targetKind='table' with live join rows and version=2 audit", async () => {
    const f = fakeV2([
      storedBlock("blk-bar", "sec-a", null),
      storedBlock("blk-old", "sec-a", "2026-10-01"),
    ]);

    const count = await materialiseSectionBlocks(f.tx, {
      venueId: "v",
      sectionIds: ["sec-a"],
      now: NOW,
      actor: ACTOR,
    });

    expect(count).toBe(1);
    expect(f.raw).toHaveBeenCalledTimes(1);
    expect(f.getVersion()).toBe(5);
    const updated = f.getBlocks().find((b) => b["id"] === "blk-bar");
    expect(updated).toMatchObject({ targetKind: "table", sectionId: null });
    const expired = f.getBlocks().find((b) => b["id"] === "blk-old");
    expect(expired).toMatchObject({ targetKind: "section", sectionId: "sec-a" });
    expect(f.blockTables).toEqual([
      { blockId: "blk-bar", tableId: "t-1", venueId: "v" },
      { blockId: "blk-bar", tableId: "t-2", venueId: "v" },
    ]);
    expect(f.changes[0]).toMatchObject({
      kind: "section_closure_materialised",
      inverse: expect.objectContaining({ version: 2 }),
    });
  });
});
