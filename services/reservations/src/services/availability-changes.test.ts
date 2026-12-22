import { describe, expect, it, vi } from "vitest";
import { Prisma } from "../generated/prisma/index.js";
import { storeClientOf } from "../test/store-client.js";

vi.mock("./database.js", () => ({ prisma: {} }));

const { listAvailabilityChanges, revertAvailabilityChange } =
  await import("./availability-changes.js");

const NOW = new Date("2026-10-25T19:00:00.000Z");
const TZ = "America/Los_Angeles";

const row = (over: Record<string, unknown>) => ({
  id: "chg-1",
  venueId: "venue-1",
  actorId: "auth0|ana",
  at: new Date("2026-10-25T18:00:00.000Z"),
  kind: "config",
  summary: "Availability updated: 0 added, 1 changed, 0 removed",
  affectedFrom: new Date("2026-10-25T00:00:00.000Z"),
  affectedTo: null,
  notifiedGuests: false,
  revertedById: null,
  inverse: { version: 2 },
  ...over,
});

/** What `newestInForce` selects of an audit row. */
const inForce = (r: ReturnType<typeof row>) => ({
  id: r.id,
  actorId: r.actorId,
  at: r.at,
  kind: r.kind,
  summary: r.summary,
  notifiedGuests: r.notifiedGuests,
  inverse: r.inverse,
});

const CURRENT_WSS = {
  id: "wss-1",
  weeklyScheduleId: "ws-1",
  venueServiceId: "vs-dinner",
  weekday: 5,
  opensAt: 1080,
  lastSeatingAt: 1260,
  closesAt: 1320,
  seating: { version: 1 as const, interval: 15 },
  bookingTypes: ["online", "phone"] as ("online" | "phone")[],
  rules: {},
};
const PRIOR_WSS = { ...CURRENT_WSS, opensAt: 1020 };

const inverseV2 = (over: Record<string, unknown> = {}) => ({
  version: 2,
  restore: {
    venueServices: [],
    weeklySchedules: [],
    weeklyScheduleServices: [PRIOR_WSS],
    dateExceptions: [],
    availabilityBlocks: [],
  },
  remove: {
    venueServices: [],
    weeklySchedules: [],
    weeklyScheduleServices: [],
    dateExceptions: [],
    availabilityBlocks: [],
  },
  operatingHours: { friday: { open: "17:00", close: "22:00" } },
  ...over,
});

function revertingTxV2(options: {
  change?: Record<string, unknown> | null;
  newest?: string;
  wss?: Record<string, unknown>;
  reservations?: unknown[];
  cas?: number;
}) {
  const wss = options.wss ?? CURRENT_WSS;
  const change =
    options.change === undefined ? row({ id: "chg-5", inverse: inverseV2() }) : options.change;
  return {
    venueService: {
      findMany: vi.fn(async () => [
        { id: "vs-dinner", name: "Dinner", position: 0, archivedAt: null },
      ]),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    weeklySchedule: {
      findMany: vi.fn(async () => [
        { id: "ws-1", name: "Regular", isDefault: true, archivedAt: null },
      ]),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    weeklyScheduleService: {
      findMany: vi.fn(async () => [wss]),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({})),
    },
    dateException: {
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    availabilityBlock: {
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    availabilityBlockTable: {
      createMany: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({})),
    },
    venue: {
      updateMany: vi.fn(async () => ({ count: options.cas ?? 1 })),
      findUnique: vi.fn(async () => ({
        id: "venue-1",
        ianaTimezone: TZ,
        settings: {},
        operatingHours: null,
        availabilityVersion: 6,
      })),
      update: vi.fn(async () => ({})),
    },
    reservation: { findMany: vi.fn(async () => options.reservations ?? []) },
    table: { findMany: vi.fn(async (): Promise<{ id: string }[]> => []) },
    floorPlanSection: { findMany: vi.fn(async () => []) },
    availabilityChange: {
      findFirst: vi.fn(async (args: { where: { id?: string } }) =>
        args.where.id ? change : { id: options.newest ?? "chg-5", inverse: change?.inverse }
      ),
      findMany: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: "chg-6" })),
      update: vi.fn(async () => ({})),
    },
  };
}

const request = { venueId: "venue-1", changeId: "chg-5", actorId: "auth0|ben", now: NOW };

describe("listAvailabilityChanges", () => {
  const query = { limit: 25, offset: 0 };

  it("reads a closure's outcome counts from the stored meta, and leaves old rows without them", async () => {
    const withOutcome = row({
      id: "chg-2",
      kind: "closure",
      inverse: {
        closure: {
          ruleId: "r",
          outcome: { cancelled: 14, moved: 1, kept: 2, closeEarly: false },
        },
      },
    });
    const old = row({ id: "chg-1", kind: "closure", inverse: { closure: { ruleId: "r" } } });
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany: vi.fn(async () => [withOutcome, old]),
        count: vi.fn(async () => 2),
        findFirst: vi.fn(async () => null),
      },
    });
    const page = await listAvailabilityChanges("venue-1", query, client);
    expect(page!.items[0]!.outcome).toEqual({
      cancelled: 14,
      moved: 1,
      kept: 2,
      closeEarly: false,
    });
    expect(page!.items[1]!.outcome).toBeNull();
  });

  it("answers an unknown venue as null", async () => {
    const client = storeClientOf({ venue: { findUnique: vi.fn(async () => null) } });
    expect(await listAvailabilityChanges("venue-1", query, client)).toBeNull();
  });

  it("pages newest first and offers Revert only on the newest change that told no guest", async () => {
    const newest = row({ id: "chg-3", at: new Date("2026-10-25T18:30:00.000Z") });
    const older = row({ id: "chg-2" });
    const findMany = vi.fn(async () => [newest, older]);
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany,
        count: vi.fn(async () => 7),
        findFirst: vi.fn(async () => inForce(newest)),
      },
    });

    const page = await listAvailabilityChanges("venue-1", { limit: 2, offset: 4 }, client);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ at: "desc" }, { id: "desc" }],
        skip: 4,
        take: 2,
      })
    );
    expect(page).toEqual({
      total: 7,
      offset: 4,
      undoable: {
        id: "chg-3",
        actorId: "auth0|ana",
        at: "2026-10-25T18:30:00.000Z",
        kind: "config",
        summary: "Availability updated: 0 added, 1 changed, 0 removed",
      },
      items: [
        expect.objectContaining({
          id: "chg-3",
          at: "2026-10-25T18:30:00.000Z",
          affectedFrom: "2026-10-25",
          affectedTo: null,
          revertible: true,
        }),
        expect.objectContaining({ id: "chg-2", revertible: false }),
      ],
    });
  });

  it("carries each row's code and data, on the entry and on the undoable change", async () => {
    const detail = { code: "tonight_ended" };
    const saved = row({ id: "save", kind: "tonight_end", summaryDetail: detail });
    const page = await listAvailabilityChanges(
      "venue-1",
      { limit: 2, offset: 0 },
      storeClientOf({
        venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
        availabilityChange: {
          findMany: vi.fn(async () => [saved, row({ id: "old" })]),
          count: vi.fn(async () => 2),
          findFirst: vi.fn(async () => ({ ...inForce(saved), summaryDetail: detail })),
        },
      })
    );
    expect(page?.items[0]).toMatchObject({ id: "save", detail });
    expect(page?.items[1]).not.toHaveProperty("detail");
    expect(page?.undoable).toMatchObject({ id: "save", detail });
  });

  it("names the undoable change even when the page holds another, and none when it told guests (#8120)", async () => {
    const page = (inForceRow: Record<string, unknown> | null) =>
      listAvailabilityChanges(
        "venue-1",
        { limit: 1, offset: 0 },
        storeClientOf({
          venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
          availabilityChange: {
            findMany: vi.fn(async () => [row({ id: "save" })]),
            count: vi.fn(async () => 2),
            findFirst: vi.fn(async () => inForceRow),
          },
        })
      );

    const reopen = row({ id: "reopen", kind: "reopen", summary: "Closure reopened (2026-12-24)" });
    expect((await page(inForce(reopen)))?.undoable).toMatchObject({ id: "reopen", kind: "reopen" });
    expect((await page(inForce(reopen)))?.items[0]?.revertible).toBe(false);
    expect((await page(inForce({ ...reopen, notifiedGuests: true })))?.undoable).toBeNull();
    expect((await page(null))?.undoable).toBeNull();
  });

  it("picks the change Undo is offered on by the version it produced, rows without one after, by time", async () => {
    const findFirst = vi.fn(async () => null);
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany: vi.fn(async () => []),
        count: vi.fn(async () => 0),
        findFirst,
      },
    });

    await listAvailabilityChanges("venue-1", { limit: 25, offset: 0 }, client);

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ version: { sort: "desc", nulls: "last" } }, { at: "desc" }, { id: "desc" }],
      })
    );
  });

  it("never offers Revert on a change that told guests, was reverted, or is itself a revert", async () => {
    const rows = [
      row({ id: "a", notifiedGuests: true }),
      row({ id: "b", revertedById: "z" }),
      row({ id: "c", kind: "revert" }),
      row({ id: "d", kind: "section_closure_materialised" }),
    ];
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany: vi.fn(async () => rows),
        count: vi.fn(async () => 4),
        findFirst: vi.fn(async () => inForce(rows[0]!)),
      },
    });

    const page = await listAvailabilityChanges("venue-1", query, client);

    expect(page?.items.map((i) => i.revertible)).toEqual([false, false, false, false]);
  });

  it("offers no Revert on a section delete's materialised closure, even as the newest change", async () => {
    const rows = [row({ id: "d", kind: "section_closure_materialised" })];
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany: vi.fn(async () => rows),
        count: vi.fn(async () => 1),
        findFirst: vi.fn(async () => inForce(rows[0]!)),
      },
    });

    const page = await listAvailabilityChanges("venue-1", query, client);

    expect(page?.items.map((i) => i.revertible)).toEqual([false]);
  });

  it("names the person from the snapshot, and leaves older rows without a name", async () => {
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany: vi.fn(async () => [
          row({ id: "named", actorName: "Ana Ruiz" }),
          row({ id: "old" }),
        ]),
        count: vi.fn(async () => 2),
        findFirst: vi.fn(async () => null),
      },
    });

    const page = await listAvailabilityChanges("venue-1", query, client);

    expect(page?.items.map((i) => i.actorName)).toEqual(["Ana Ruiz", null]);
  });

  it("returns actedVia 'agent' for an agent-made change and null otherwise", async () => {
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany: vi.fn(async () => [row({ id: "bot", actedVia: "agent" }), row({ id: "hand" })]),
        count: vi.fn(async () => 2),
        findFirst: vi.fn(async () => null),
      },
    });

    const page = await listAvailabilityChanges("venue-1", query, client);

    expect(page?.items.map((i) => i.actedVia)).toEqual(["agent", null]);
  });

  it("stamps the revert row with acted_via when the undo came through the agent", async () => {
    const tx = revertingTxV2({});

    await revertAvailabilityChange(
      { ...request, actedVia: "agent", expectedVersion: 5 },
      storeClientOf(tx)
    );

    expect(tx.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ actedVia: "agent" }) })
    );
  });

  it("filters by made-on dates as the venue's local days, person and type", async () => {
    const findMany = vi.fn(async () => []);
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany,
        count: vi.fn(async () => 0),
        findFirst: vi.fn(async () => null),
      },
    });

    await listAvailabilityChanges(
      "venue-1",
      { ...query, from: "2026-10-01", to: "2026-10-31", actorId: "auth0|ana", kind: "revert" },
      client
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          venueId: "venue-1",
          actorId: "auth0|ana",
          kind: "revert",
          at: {
            gte: new Date("2026-10-01T07:00:00.000Z"),
            lt: new Date("2026-11-01T07:00:00.000Z"),
          },
        },
      })
    );
  });

  it("spans a daylight-saving change with the offset in force on each boundary", async () => {
    const findMany = vi.fn(async () => []);
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany,
        count: vi.fn(async () => 0),
        findFirst: vi.fn(async () => null),
      },
    });

    await listAvailabilityChanges(
      "venue-1",
      { ...query, from: "2026-11-01", to: "2026-11-01" },
      client
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          venueId: "venue-1",
          at: {
            gte: new Date("2026-11-01T07:00:00.000Z"),
            lt: new Date("2026-11-02T08:00:00.000Z"),
          },
        },
      })
    );
  });
});

describe("listAvailabilityChanges in a zone whose local midnight does not exist", () => {
  it("begins the day at the first real instant, so the previous day owns late changes", async () => {
    const findMany = vi.fn(async () => []);
    const client = storeClientOf({
      venue: {
        findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: "America/Santiago" })),
      },
      availabilityChange: {
        findMany,
        count: vi.fn(async () => 0),
        findFirst: vi.fn(async () => null),
      },
    });

    await listAvailabilityChanges(
      "venue-1",
      { limit: 25, offset: 0, from: "2026-09-05", to: "2026-09-05" },
      client
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          venueId: "venue-1",
          at: {
            gte: new Date("2026-09-05T04:00:00.000Z"),
            lt: new Date("2026-09-06T04:00:00.000Z"),
          },
        },
      })
    );
  });
});

describe("ADR-041 V2 history & revert (version = 1 read-only, version = 2 revertible)", () => {
  it("snapshots the reverting person's name on the revert row", async () => {
    const tx = revertingTxV2({});

    await revertAvailabilityChange(
      { ...request, actorName: "Ben Ito", expectedVersion: 5 },
      storeClientOf(tx)
    );

    expect(tx.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: "revert", actorName: "Ben Ito" }),
      })
    );
  });

  it("marks the revert's code when the undone change had one, and writes none when it had none", async () => {
    const detail = { code: "config_saved", added: 0, changed: 1, removed: 0 };
    const withDetail = revertingTxV2({
      change: row({ id: "chg-5", inverse: inverseV2(), summaryDetail: detail }),
    });
    await revertAvailabilityChange({ ...request, expectedVersion: 5 }, storeClientOf(withDetail));
    expect(withDetail.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ summaryDetail: { ...detail, reverted: true } }),
      })
    );

    const without = revertingTxV2({});
    await revertAvailabilityChange({ ...request, expectedVersion: 5 }, storeClientOf(without));
    const data = (
      without.availabilityChange.create.mock.calls[0] as unknown as [{ data: object }]
    )[0].data;
    expect(data).not.toHaveProperty("summaryDetail");
  });

  it("answers a stale version with the change that won, touching nothing", async () => {
    const tx = revertingTxV2({ cas: 0 });
    tx.availabilityChange.findFirst = vi.fn(async () => ({
      id: "chg-9",
      actorId: "auth0|ana",
      at: NOW,
      kind: "config",
      summary: "Availability updated",
    })) as never;

    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 4 },
      storeClientOf(tx)
    );

    expect(outcome.kind).toBe("version_conflict");
    expect(tx.availabilityChange.create).not.toHaveBeenCalled();
  });

  it("answers an unknown change as change_not_found", async () => {
    const tx = revertingTxV2({ change: null });
    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );
    expect(outcome).toEqual({ kind: "change_not_found" });
    expect(tx.weeklyScheduleService.update).not.toHaveBeenCalled();
  });

  it.each([
    ["guests_notified", { notifiedGuests: true }, undefined],
    ["already_reverted", { revertedById: "chg-9" }, undefined],
    ["not_revertable", { kind: "revert" }, undefined],
    ["not_revertable", { kind: "section_closure_materialised" }, undefined],
    ["superseded", {}, "chg-7"],
  ])("refuses with %s and writes nothing", async (reason, over, newest) => {
    const tx = revertingTxV2({
      change: row({ id: "chg-5", inverse: inverseV2(), ...over }),
      newest,
    });

    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );

    expect(outcome).toEqual({ kind: "refused", reason });
    expect(tx.weeklyScheduleService.update).not.toHaveBeenCalled();
    expect(tx.availabilityChange.create).not.toHaveBeenCalled();
  });

  it("refuses with the stranded bookings the revert would leave outside service", async () => {
    // Fri 2026-11-06 22:30 Pacific: served now (closes 23:00), not after the revert.
    const stretched = { ...CURRENT_WSS, lastSeatingAt: 1320, closesAt: 1380 };
    const tx = revertingTxV2({
      wss: stretched,
      change: row({
        id: "chg-5",
        inverse: inverseV2({
          restore: {
            venueServices: [],
            weeklySchedules: [],
            weeklyScheduleServices: [CURRENT_WSS],
            dateExceptions: [],
            availabilityBlocks: [],
          },
        }),
      }),
      reservations: [
        {
          id: "res-1",
          tableId: null,
          startTime: new Date("2026-11-07T06:30:00.000Z"),
          partySize: 2,
          date: new Date("2026-11-06T00:00:00.000Z"),
        },
      ],
    });

    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );

    expect(outcome).toEqual({
      kind: "stranded",
      reservations: [expect.objectContaining({ id: "res-1" })],
    });
    expect(tx.availabilityChange.create).not.toHaveBeenCalled();
    expect(tx.availabilityChange.update).not.toHaveBeenCalled();
  });

  it("undoes a venue's first save back to no hours, restoring the column as null", async () => {
    const tx = revertingTxV2({
      change: row({
        id: "chg-5",
        inverse: inverseV2({
          restore: {
            venueServices: [],
            weeklySchedules: [],
            weeklyScheduleServices: [],
            dateExceptions: [],
            availabilityBlocks: [],
          },
          remove: {
            venueServices: ["vs-dinner"],
            weeklySchedules: ["ws-1"],
            weeklyScheduleServices: ["wss-1"],
            dateExceptions: [],
            availabilityBlocks: [],
          },
          operatingHours: null,
        }),
      }),
    });

    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );

    expect(outcome).toEqual({ kind: "saved", version: 6, changeId: "chg-6" });
    expect(tx.venue.update).toHaveBeenCalledWith({
      where: { id: "venue-1" },
      data: { operatingHours: Prisma.DbNull },
    });
  });

  it("leaves a reverted closure's outcome rows alone", async () => {
    const tx = revertingTxV2({
      change: row({ id: "chg-5", kind: "closure", notifiedGuests: false, inverse: inverseV2() }),
    });
    const closureOutcome = {
      delete: vi.fn(),
      deleteMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
    };

    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf({ ...tx, closureOutcome })
    );

    expect(outcome).toEqual({ kind: "saved", version: 6, changeId: "chg-6" });
    for (const fn of Object.values(closureOutcome)) expect(fn).not.toHaveBeenCalled();
  });

  it("marks pre-fold inverse.version = 1 entries as revertible: false and undoable: null", async () => {
    const preFold = row({ id: "chg-v1", inverse: { version: 1, restore: {}, remove: {} } });
    const client = storeClientOf({
      venue: { findUnique: vi.fn(async () => ({ id: "venue-1", ianaTimezone: TZ })) },
      availabilityChange: {
        findMany: vi.fn(async () => [preFold]),
        count: vi.fn(async () => 1),
        findFirst: vi.fn(async () => inForce(preFold)),
      },
    });

    const page = await listAvailabilityChanges("venue-1", { limit: 25, offset: 0 }, client);
    expect(page?.items[0]?.revertible).toBe(false);
    expect(page?.undoable).toBeNull();
  });

  it("refuses revert on a pre-fold inverse.version = 1 entry with not_revertable", async () => {
    const tx = revertingTxV2({
      change: row({ id: "chg-5", inverse: { version: 1, restore: {}, remove: {} } }),
    });
    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );
    expect(outcome).toEqual({ kind: "refused", reason: "not_revertable" });
    expect(tx.availabilityChange.create).not.toHaveBeenCalled();
  });

  it("refuses an unreadable inverse as not_revertable", async () => {
    const tx = revertingTxV2({ change: row({ id: "chg-5", inverse: { version: 2 } }) });
    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );
    expect(outcome).toEqual({ kind: "refused", reason: "not_revertable" });
  });

  it("reverts a post-fold inverse.version = 2 entry cleanly and writes a version = 2 revert audit row", async () => {
    const tx = revertingTxV2({ change: row({ id: "chg-5", inverse: inverseV2() }) });
    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );

    expect(outcome).toEqual({ kind: "saved", version: 6, changeId: "chg-6" });
    expect(tx.weeklyScheduleService.update).toHaveBeenCalledWith({
      where: { id: "wss-1" },
      data: expect.objectContaining({ opensAt: 1020 }),
    });
    expect(tx.availabilityChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: "revert",
          inverse: expect.objectContaining({ version: 2 }),
        }),
      })
    );
    expect(tx.availabilityChange.update).toHaveBeenCalledWith({
      where: { id: "chg-5" },
      data: { revertedById: "chg-6" },
    });
  });

  it("revives soft-deleted DateException and AvailabilityBlock rows during a version = 2 revert", async () => {
    const revivedExc = {
      id: "exc-gone",
      kind: "closed",
      startsOn: "2026-12-25",
      endsOn: "2026-12-25",
      source: "manual",
    };
    const revivedBlk = {
      id: "blk-gone",
      targetKind: "table",
      tableIds: ["t-1"],
      startsOn: "2026-12-26",
      endsOn: "2026-12-26",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual",
    };
    const tx = revertingTxV2({
      change: row({
        id: "chg-5",
        inverse: inverseV2({
          restore: {
            venueServices: [],
            weeklySchedules: [],
            weeklyScheduleServices: [],
            dateExceptions: [revivedExc],
            availabilityBlocks: [revivedBlk],
          },
        }),
      }),
    });
    tx.table.findMany.mockResolvedValueOnce([{ id: "t-1" }]);

    const outcome = await revertAvailabilityChange(
      { ...request, expectedVersion: 5 },
      storeClientOf(tx)
    );

    expect(outcome).toEqual({ kind: "saved", version: 6, changeId: "chg-6" });
    expect(tx.dateException.update).toHaveBeenCalledWith({
      where: { id: "exc-gone" },
      data: expect.objectContaining({ kind: "closed", deletedAt: null }),
    });
    expect(tx.availabilityBlock.update).toHaveBeenCalledWith({
      where: { id: "blk-gone" },
      data: expect.objectContaining({ targetKind: "table", deletedAt: null }),
    });
    expect(tx.availabilityBlockTable.createMany).toHaveBeenCalledWith({
      data: [{ blockId: "blk-gone", tableId: "t-1", venueId: "venue-1" }],
    });
  });
});
