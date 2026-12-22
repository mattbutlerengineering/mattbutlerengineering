import { describe, expect, it, vi } from "vitest";
import type { StoreDb } from "./availability-config-shared.js";
import { materialiseSectionBlocks } from "./section-closure-materialise.js";

const NOW = new Date("2026-10-25T19:00:00.000Z"); // Sun Oct 25, noon in Los Angeles
const ACTOR = { actorId: "mgr-1", actorName: "Mia" };

describe("materialiseSectionBlocks", () => {
  const storedBlock = (
    id: string,
    sectionId: string,
    endsOn: string | null,
    startsOn = "2026-10-20"
  ) => ({
    id,
    venueId: "v",
    targetKind: "section",
    venueServiceId: null,
    channels: [],
    sectionId,
    startsOn: new Date(`${startsOn}T00:00:00.000Z`),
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
      setBlocks: (next: Record<string, unknown>[]) => {
        currentBlocks = next;
      },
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

  it("writes one History row and bumps once for every live section block it converts", async () => {
    const f = fakeV2([
      storedBlock("blk-bar", "sec-a", "2026-11-30", "2026-10-20"),
      storedBlock("blk-patio", "sec-a", null, "2026-12-01"),
    ]);

    expect(
      await materialiseSectionBlocks(f.tx, {
        venueId: "v",
        sectionIds: ["sec-a"],
        now: NOW,
        actor: ACTOR,
      })
    ).toBe(2);

    expect(f.getVersion()).toBe(5);
    expect(f.getBlocks().map((b) => [b["targetKind"], b["sectionId"]])).toEqual([
      ["table", null],
      ["table", null],
    ]);
    expect(f.changes).toHaveLength(1);
    expect(f.changes[0]).toMatchObject({
      kind: "section_closure_materialised",
      summary: "Section deleted: 2 closures now close its tables",
      summaryDetail: { code: "section_closure_materialised" },
    });
  });

  it("materialises a section block committed while waiting for the venue lock", async () => {
    const f = fakeV2([]);
    f.raw.mockImplementationOnce(async () => {
      f.setBlocks([storedBlock("blk-late", "sec-a", null)]);
      return 1;
    });

    expect(
      await materialiseSectionBlocks(f.tx, {
        venueId: "v",
        sectionIds: ["sec-a"],
        now: NOW,
        actor: ACTOR,
      })
    ).toBe(1);

    expect(f.getBlocks().map((b) => [b["targetKind"], b["sectionId"]])).toEqual([["table", null]]);
    expect(f.changes).toHaveLength(1);
  });

  it("changes nothing, bumps nothing and writes no row when no live block names the section", async () => {
    const f = fakeV2([
      storedBlock("blk-old", "sec-a", "2026-10-01"),
      storedBlock("blk-other", "sec-b", null),
    ]);

    expect(
      await materialiseSectionBlocks(f.tx, {
        venueId: "v",
        sectionIds: ["sec-a"],
        now: NOW,
        actor: ACTOR,
      })
    ).toBe(0);

    expect(f.getVersion()).toBe(4);
    expect(f.changes).toEqual([]);
  });

  it("does not touch the store at all for no sections", async () => {
    const f = fakeV2([storedBlock("blk-bar", "sec-a", null)]);
    expect(
      await materialiseSectionBlocks(f.tx, {
        venueId: "v",
        sectionIds: [],
        now: NOW,
        actor: ACTOR,
      })
    ).toBe(0);
    expect(f.raw).not.toHaveBeenCalled();
    expect(f.getVersion()).toBe(4);
  });

  it("reads today in the venue's own zone", async () => {
    // 02:00 UTC on 26 Oct is still 25 Oct in Los Angeles, so a block ending 25 Oct is live.
    const f = fakeV2([storedBlock("blk-edge", "sec-a", "2026-10-25")]);
    const early = new Date("2026-10-26T02:00:00.000Z");
    expect(
      await materialiseSectionBlocks(f.tx, {
        venueId: "v",
        sectionIds: ["sec-a"],
        now: early,
        actor: ACTOR,
      })
    ).toBe(1);
  });
});
