import { describe, expect, it, vi } from "vitest";
import { currentServiceDateV2, resolveDayV2 } from "@mbe/availability";
import type { SetTonightBody } from "@mbe/types";

vi.mock("./database.js", () => ({ prisma: {} }));

const { setTonight, endTonight } = await import("./tonight-command.js");
const { getAvailabilityConfigV2 } = await import("./availability-config-v2.js");
const { createClosureV2 } = await import("./closure-command.js");

const NOW = new Date("2026-10-25T19:00:00.000Z"); // Sun Oct 25, noon in Los Angeles
const TZ = "America/Los_Angeles";
const TODAY = "2026-10-25";
const MIDNIGHT_AFTER = "2026-10-26T07:00:00.000Z"; // end of Sunday's service day (PDT)
const HOST = { isManager: false, actorId: "host-1" };
const MANAGER = { isManager: true, actorId: "mgr-1" };

interface World {
  version: number;
  hostEmergencyClose: boolean;
  bookingTypes: string[];
  dateExceptions: Record<string, unknown>[];
  availabilityBlocks: Record<string, unknown>[];
  blockTables: { blockId: string; tableId: string; venueId: string }[];
  changes: {
    id: string;
    actorId: string;
    kind: string;
    summary: string;
    inverse: unknown;
    version?: number;
  }[];
  /** Replaces default Dinner weekly schedule rows (e.g. a varied week). */
  variedWeek?: {
    venueServices: Record<string, unknown>[];
    weeklyScheduleServices: Record<string, unknown>[];
  };
}

const world = (patch: Partial<World> = {}): World => ({
  version: 4,
  hostEmergencyClose: false,
  bookingTypes: ["online", "phone"],
  dateExceptions: [],
  availabilityBlocks: [],
  blockTables: [],
  changes: [],
  ...patch,
});

function fakeClient(w: World) {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    $executeRawUnsafe: vi.fn(async () => 0),
    venue: {
      findUnique: vi.fn(async () => ({
        ianaTimezone: TZ,
        settings: {},
        operatingHours: null,
        availabilityVersion: w.version,
        hostEmergencyClose: w.hostEmergencyClose,
      })),
      updateMany: vi.fn(async ({ where }: { where: { availabilityVersion: number } }) => {
        if (where.availabilityVersion !== w.version) return { count: 0 };
        w.version += 1;
        return { count: 1 };
      }),
      update: vi.fn(async ({ data }: { data?: { availabilityVersion?: unknown } } = {}) => {
        if (data?.availabilityVersion) w.version += 1;
        return { availabilityVersion: w.version };
      }),
    },
    venueService: {
      findMany: vi.fn(async () =>
        w.variedWeek
          ? w.variedWeek.venueServices
          : [{ id: "vs-dinner", venueId: "v", name: "Dinner", position: 0, archivedAt: null }]
      ),
    },
    weeklySchedule: {
      findMany: vi.fn(async () => [
        { id: "ws-reg", venueId: "v", name: "Regular", isDefault: true, archivedAt: null },
        { id: "ws-hol", venueId: "v", name: "Holiday", isDefault: false, archivedAt: null },
      ]),
    },
    weeklyScheduleService: {
      findMany: vi.fn(async () =>
        w.variedWeek
          ? w.variedWeek.weeklyScheduleServices
          : [
              ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
                id: `wss-reg-${weekday}`,
                venueId: "v",
                weeklyScheduleId: "ws-reg",
                venueServiceId: "vs-dinner",
                weekday,
                opensAt: 1020,
                lastSeatingAt: 1260,
                closesAt: 1380,
                seating: { version: 1, interval: 15 },
                bookingTypes: w.bookingTypes,
                rules: {},
              })),
              {
                id: "wss-hol-0",
                venueId: "v",
                weeklyScheduleId: "ws-hol",
                venueServiceId: "vs-dinner",
                weekday: 0,
                opensAt: 960,
                lastSeatingAt: 1200,
                closesAt: 1320,
                seating: { version: 1, interval: 15 },
                bookingTypes: w.bookingTypes,
                rules: {},
              },
            ]
      ),
    },
    dateException: {
      findMany: vi.fn(async () => w.dateExceptions.filter((e) => e["deletedAt"] == null)),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const services =
          data["services"] && typeof data["services"] === "object" && "services" in data["services"]
            ? data["services"]
            : null;
        w.dateExceptions = [...w.dateExceptions, { deletedAt: null, ...data, services }];
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const patch = { ...data };
          if (
            "services" in patch &&
            !(
              patch["services"] &&
              typeof patch["services"] === "object" &&
              "services" in patch["services"]
            )
          ) {
            patch["services"] = null;
          }
          w.dateExceptions = w.dateExceptions.map((e) =>
            e["id"] === where.id ? { ...e, ...patch } : e
          );
        }
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: { in: string[] } };
          data: Record<string, unknown>;
        }) => {
          w.dateExceptions = w.dateExceptions.map((e) =>
            where.id.in.includes(e["id"] as string) ? { ...e, ...data } : e
          );
          return { count: where.id.in.length };
        }
      ),
    },
    availabilityBlock: {
      findMany: vi.fn(async () =>
        w.availabilityBlocks
          .filter((b) => b["deletedAt"] == null)
          .map((b) => ({
            ...b,
            tables: w.blockTables
              .filter((t) => t.blockId === b["id"])
              .map((t) => ({ tableId: t.tableId })),
          }))
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const win =
          data["window"] && typeof data["window"] === "object" && "from" in data["window"]
            ? data["window"]
            : null;
        w.availabilityBlocks = [
          ...w.availabilityBlocks,
          {
            deletedAt: null,
            repeatWeekdays: [],
            excludedDates: [],
            channels: [],
            ...data,
            window: win,
          },
        ];
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          w.availabilityBlocks = w.availabilityBlocks.map((b) =>
            b["id"] === where.id ? { ...b, ...data } : b
          );
        }
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: { in: string[] } };
          data: Record<string, unknown>;
        }) => {
          w.availabilityBlocks = w.availabilityBlocks.map((b) =>
            where.id.in.includes(b["id"] as string) ? { ...b, ...data } : b
          );
          return { count: where.id.in.length };
        }
      ),
    },
    availabilityBlockTable: {
      createMany: vi.fn(
        async ({ data }: { data: { blockId: string; tableId: string; venueId: string }[] }) => {
          w.blockTables = [...w.blockTables, ...data];
        }
      ),
      deleteMany: vi.fn(async ({ where }: { where: { blockId?: string | { in: string[] } } }) => {
        const ids = typeof where.blockId === "string" ? [where.blockId] : (where.blockId?.in ?? []);
        w.blockTables = w.blockTables.filter((t) => !ids.includes(t.blockId));
        return { count: 1 };
      }),
    },
    floorPlanSection: { findMany: vi.fn(async () => []) },
    table: {
      findMany: vi.fn(async ({ where }: { where?: { isActive?: boolean } } = {}) =>
        [
          { id: "t-1", isActive: true },
          { id: "t-2", isActive: true },
          { id: "t-3", isActive: false },
        ].filter((t) => where?.isActive === undefined || t.isActive === where.isActive)
      ),
    },
    availabilityChange: {
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { inverse?: { path?: string[]; equals?: unknown }; revertedById?: null };
        }) => {
          const path = where.inverse?.path;
          const wanted = where.inverse?.equals;
          if (!path) return w.changes.at(-1) ?? null;
          return (
            [...w.changes].reverse().find((c) => {
              const undone = (c as { revertedById?: string | null }).revertedById != null;
              if (where.revertedById === null && undone) return false;
              let cur: unknown = c.inverse;
              for (const key of path) {
                cur = (cur as Record<string, unknown> | undefined)?.[key];
              }
              return cur === wanted;
            }) ?? null
          );
        }
      ),
      findMany: vi.fn(
        async ({ where, take }: { where: { version: { gt: number } }; take: number }) =>
          w.changes
            .filter((c) => (c.version ?? 0) > where.version.gt)
            .sort((a, b) => (b.version ?? 0) - (a.version ?? 0))
            .slice(0, take)
            .map((c) => ({ ...c, at: new Date(0) }))
      ),
      create: vi.fn(async ({ data }: { data: World["changes"][number] }) => {
        const change = { ...data, id: `chg-${w.changes.length + 1}` };
        w.changes = [...w.changes, change];
        return { id: change.id };
      }),
    },
  };
  const client = {
    $transaction: vi.fn(async (work: (t: unknown) => Promise<unknown>) => {
      const snapshot = structuredClone(w);
      try {
        return await work(tx);
      } catch (error) {
        Object.assign(w, snapshot);
        throw error;
      }
    }),
  } as never;
  return { client, tx };
}

const body = (change: SetTonightBody["change"], patch: Partial<SetTonightBody> = {}) =>
  ({ expectedVersion: 4, ruleId: "t-new", change, decisions: [], ...patch }) as SetTonightBody;

const run = (
  w: World,
  b: SetTonightBody,
  opts: { caller?: typeof HOST; now?: Date; createClosureV2?: ReturnType<typeof vi.fn> } = {}
) => {
  const { client } = fakeClient(w);
  return setTonight(
    { venueId: "v", caller: opts.caller ?? HOST, body: b, now: opts.now ?? NOW },
    client,
    { createClosureV2: (opts.createClosureV2 ?? vi.fn()) as never }
  );
};

describe("setTonight", () => {
  it("pauses online booking as a whole-day channel block ending at the service-day boundary", async () => {
    const w = world();
    const outcome = await run(w, body({ type: "pause_online" }));

    expect(outcome).toMatchObject({
      kind: "saved",
      result: {
        ruleId: "t-new",
        version: 5,
        serviceDate: TODAY,
        expiresAt: MIDNIGHT_AFTER,
        outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
      },
      postCommit: null,
    });
    expect(w.availabilityBlocks).toHaveLength(1);
    expect(w.availabilityBlocks[0]).toMatchObject({
      id: "t-new",
      targetKind: "channel",
      channels: ["online"],
      source: "tonight",
      window: null,
      expiresAt: new Date(MIDNIGHT_AFTER),
      createdBy: "host-1",
    });
    expect(w.changes[0]).toMatchObject({
      kind: "tonight",
      actorId: "host-1",
      version: 5,
      summary: "Tonight: online booking paused",
      summaryDetail: { code: "tonight_pause_online" },
    });
  });

  it("writes a windowed channel AvailabilityBlock for pause_online with ADR-029 from/to", async () => {
    const w = world();
    const outcome = await run(w, body({ type: "pause_online", from: 1470, to: 1500 }));

    expect(outcome).toMatchObject({ kind: "saved", postCommit: null });
    expect(w.availabilityBlocks).toHaveLength(1);
    expect(w.availabilityBlocks[0]).toMatchObject({
      id: "t-new",
      targetKind: "channel",
      channels: ["online"],
      source: "tonight",
      window: { version: 1, from: 1470, to: 1500 },
    });
  });

  it("blocks tables for the rest of tonight through AvailabilityBlockTable", async () => {
    const w = world();
    const outcome = await run(w, body({ type: "block_tables", tableIds: ["t-1", "t-2"] }), {
      caller: MANAGER,
    });

    expect(outcome.kind).toBe("saved");
    expect(w.availabilityBlocks[0]).toMatchObject({
      targetKind: "table",
      source: "tonight",
      window: null,
    });
    expect(w.blockTables).toEqual([
      { blockId: "t-new", tableId: "t-1", venueId: "v" },
      { blockId: "t-new", tableId: "t-2", venueId: "v" },
    ]);
  });

  it("refuses a table block naming a table the venue does not have", async () => {
    const w = world();
    const outcome = await run(w, body({ type: "block_tables", tableIds: ["t-1", "other"] }));

    expect(outcome).toMatchObject({
      kind: "invalid",
      issues: [expect.objectContaining({ code: "unknown_reference" })],
    });
    expect(w.availabilityBlocks).toEqual([]);
    expect(w.version).toBe(4);
  });

  it("refuses a close-early naming a service the venue does not have, through createClosureV2", async () => {
    const w = world();
    const { client, tx } = fakeClient(w);
    Object.assign(tx, {
      closureOutcome: { count: vi.fn(async () => 0) },
      reservation: { findMany: vi.fn(async () => []) },
      reservationHold: { findMany: vi.fn(async () => []) },
    });
    const outcome = await setTonight(
      {
        venueId: "v",
        caller: MANAGER,
        body: body({ type: "close_early", closeAt: 1260, venueServiceId: "vs-other" }),
        now: NOW,
      },
      client,
      { createClosureV2: (input) => createClosureV2(input, client) }
    );

    expect(outcome).toMatchObject({
      kind: "invalid",
      issues: [expect.objectContaining({ code: "unknown_reference" })],
    });
    expect(w.availabilityBlocks).toEqual([]);
  });

  it("writes a stop window as a venue block and pacing as a DateException", async () => {
    const w = world();
    await run(w, body({ type: "stop_window", from: 1170, to: 1200 }));
    await run(w, body({ type: "pacing", covers: 12 }, { expectedVersion: 5, ruleId: "t-2" }));

    expect(w.availabilityBlocks[0]).toMatchObject({
      targetKind: "venue",
      window: { version: 1, from: 1170, to: 1200 },
      source: "tonight",
    });
    expect(w.dateExceptions[0]).toMatchObject({
      id: "t-2",
      kind: "different_hours",
      pacingCap: 12,
      source: "tonight",
    });
  });

  describe("a stop window over the entire service is the emergency close", () => {
    const wholeNight = body({ type: "stop_window", from: 1020, to: 1440 });

    it("refuses a Host without the grant and writes nothing", async () => {
      const w = world();
      expect(await run(w, wholeNight)).toEqual({ kind: "forbidden" });
      expect(w.availabilityBlocks).toEqual([]);
      expect(w.version).toBe(4);
    });

    it("lets a Host with the grant, and a Manager, through the permission check", async () => {
      const granted = world({ hostEmergencyClose: true });
      expect((await run(granted, wholeNight)).kind).toBe("saved");
      expect((await run(world(), wholeNight, { caller: MANAGER })).kind).toBe("saved");
    });

    it("still lets a Host stop a window that leaves the service bookable", async () => {
      const w = world();
      expect((await run(w, body({ type: "stop_window", from: 1170, to: 1200 }))).kind).toBe(
        "saved"
      );
    });
  });

  describe("a table block or online pause that leaves nothing bookable is the emergency close", () => {
    const allTables = body({ type: "block_tables", tableIds: ["t-1", "t-2"] });

    it("refuses a Host blocking every table and writes nothing", async () => {
      const w = world();
      expect(await run(w, allTables)).toEqual({ kind: "forbidden" });
      expect(w.availabilityBlocks).toEqual([]);
      expect(w.version).toBe(4);
    });

    it("refuses a Host whose second block leaves no active table", async () => {
      const w = world();
      const first = await run(w, body({ type: "block_tables", tableIds: ["t-1"] }));
      expect(first.kind).toBe("saved");
      const second = body(
        { type: "block_tables", tableIds: ["t-2"] },
        { expectedVersion: 5, ruleId: "t-2" }
      );
      expect(await run(w, second)).toEqual({ kind: "forbidden" });
      expect(w.availabilityBlocks).toHaveLength(1);
    });

    it("refuses a Host pausing online on an online-only service", async () => {
      const w = world({ bookingTypes: ["online"] });
      expect(await run(w, body({ type: "pause_online" }))).toEqual({ kind: "forbidden" });
      expect(w.availabilityBlocks).toEqual([]);
    });

    it("lets a Host block some tables or pause online while phone stays open", async () => {
      expect((await run(world(), body({ type: "block_tables", tableIds: ["t-1"] }))).kind).toBe(
        "saved"
      );
      expect((await run(world(), body({ type: "pause_online" }))).kind).toBe("saved");
    });

    it("lets a Manager, and a Host with the grant, block every table", async () => {
      expect((await run(world(), allTables, { caller: MANAGER })).kind).toBe("saved");
      expect((await run(world({ hostEmergencyClose: true }), allTables)).kind).toBe("saved");
    });
  });

  it("refuses a stop window that ends before it starts", async () => {
    const outcome = await run(world(), body({ type: "stop_window", from: 1200, to: 1170 }));
    expect(outcome).toMatchObject({ kind: "invalid" });
  });

  it("refuses a stale version without writing", async () => {
    const w = world();
    const outcome = await run(w, body({ type: "pause_online" }, { expectedVersion: 3 }));
    expect(outcome.kind).toBe("version_conflict");
    expect(w.availabilityBlocks).toEqual([]);
  });

  it("answers a retry of the same ruleId with the first result and writes nothing more", async () => {
    const w = world();
    const first = await run(w, body({ type: "pause_online" }));
    const again = await run(w, body({ type: "pause_online" }, { expectedVersion: 4 }));

    expect(again).toEqual(first);
    expect(w.availabilityBlocks).toHaveLength(1);
    expect(w.version).toBe(5);
  });

  it("refuses an id that already names a different Tonight change", async () => {
    const w = world();
    await run(w, body({ type: "pause_online" }));
    const outcome = await run(w, body({ type: "pacing", covers: 8 }, { expectedVersion: 5 }));
    expect(outcome.kind).toBe("closure_exists");
  });

  it("delegates close_early to createClosureV2, subsuming overlapping Tonight stop_window blocks", async () => {
    const w = world();
    w.availabilityBlocks = [
      {
        id: "blk-tonight-stop",
        venueId: "v",
        targetKind: "venue",
        venueServiceId: null,
        channels: [],
        sectionId: null,
        startsOn: new Date(`${TODAY}T00:00:00.000Z`),
        endsOn: new Date(`${TODAY}T00:00:00.000Z`),
        repeatWeekdays: [],
        excludedDates: [],
        window: { version: 1, from: 1260, to: 1320 },
        source: "tonight",
        expiresAt: new Date(MIDNIGHT_AFTER),
        guestMessage: null,
        staffNote: null,
        deletedAt: null,
      },
      {
        id: "blk-manual-stop",
        venueId: "v",
        targetKind: "venue",
        venueServiceId: null,
        channels: [],
        sectionId: null,
        startsOn: new Date(`${TODAY}T00:00:00.000Z`),
        endsOn: new Date(`${TODAY}T00:00:00.000Z`),
        repeatWeekdays: [],
        excludedDates: [],
        window: { version: 1, from: 1260, to: 1320 },
        source: "manual",
        expiresAt: null,
        guestMessage: null,
        staffNote: null,
        deletedAt: null,
      },
    ];
    const { client } = fakeClient(w);
    const createClosureV2Mock = vi.fn(async () => ({
      kind: "saved" as const,
      result: {
        ruleId: "t-close",
        version: 5,
        changeId: "chg-close",
        outcomes: { cancel: 1, move: 0, keep_notify: 0, keep_silent: 0 },
      },
      postCommit: null,
    }));

    const outcome = await setTonight(
      {
        venueId: "v",
        caller: MANAGER,
        body: body({ type: "close_early", closeAt: 1200 }, { ruleId: "t-close" }),
        now: NOW,
      },
      client,
      { createClosureV2: createClosureV2Mock as never }
    );

    expect(outcome).toMatchObject({
      kind: "saved",
      result: { ruleId: "t-close", serviceDate: TODAY, expiresAt: MIDNIGHT_AFTER },
    });
    expect(createClosureV2Mock).toHaveBeenCalledWith(
      expect.objectContaining({
        allowSubsumedTonightRemovals: true,
        body: expect.objectContaining({
          target: {
            kind: "block",
            block: expect.objectContaining({
              id: "t-close",
              targetKind: "venue",
              source: "tonight",
              window: { version: 1, from: 1200, to: 2880 },
            }),
          },
          alongside: expect.objectContaining({
            removeBlocks: ["blk-tonight-stop"],
          }),
        }),
      }),
      client
    );
  });

  it("refuses a different closeAt under the same ruleId and replays the same one", async () => {
    const w = world();
    w.availabilityBlocks = [
      {
        id: "t-new",
        venueId: "v",
        targetKind: "venue",
        venueServiceId: null,
        channels: [],
        sectionId: null,
        startsOn: new Date(`${TODAY}T00:00:00.000Z`),
        endsOn: new Date(`${TODAY}T00:00:00.000Z`),
        repeatWeekdays: [],
        excludedDates: [],
        window: { version: 1, from: 1260, to: 2880 },
        source: "tonight",
        expiresAt: new Date(MIDNIGHT_AFTER),
        guestMessage: null,
        staffNote: null,
        deletedAt: null,
      },
    ];
    const mock = vi.fn(async () => ({
      kind: "saved" as const,
      result: {
        ruleId: "t-new",
        version: 5,
        changeId: "chg-1",
        outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
      },
      postCommit: null,
    }));

    expect(
      await run(w, body({ type: "close_early", closeAt: 1200 }), { createClosureV2: mock })
    ).toEqual({ kind: "closure_exists" });
    expect(mock).not.toHaveBeenCalled();

    expect(
      (await run(w, body({ type: "close_early", closeAt: 1260 }), { createClosureV2: mock })).kind
    ).toBe("saved");
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("answers an unknown venue with not_found", async () => {
    const w = world();
    const { client, tx } = fakeClient(w);
    tx.venue.findUnique.mockResolvedValue(null as never);
    const outcome = await setTonight(
      { venueId: "v", caller: HOST, body: body({ type: "pause_online" }), now: NOW },
      client,
      { createClosureV2: vi.fn() as never }
    );
    expect(outcome.kind).toBe("not_found");
  });
});

describe("Tonight pacing overlays", () => {
  it("overlays pacing in place onto an existing different_hours exception and restores cleanly on endTonight", async () => {
    const w = world();
    const customServices = {
      version: 1,
      services: [
        {
          venueServiceId: "vs-dinner",
          opensAt: 900,
          lastSeatingAt: 1140,
          closesAt: 1260,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      ],
    };
    w.dateExceptions = [
      {
        id: "exc-custom",
        venueId: "v",
        kind: "different_hours",
        startsOn: new Date(`${TODAY}T00:00:00.000Z`),
        endsOn: new Date(`${TODAY}T00:00:00.000Z`),
        services: customServices,
        pacingCap: null,
        bookingOpensAt: null,
        source: "manual",
        holidayKey: null,
        guestMessage: "Special menu",
        staffNote: null,
        expiresAt: null,
        deletedAt: null,
      },
    ];
    const { client } = fakeClient(w);

    const saved = await setTonight(
      {
        venueId: "v",
        caller: HOST,
        body: body({ type: "pacing", covers: 10 }, { ruleId: "t-pace" }),
        now: NOW,
      },
      client
    );
    expect(saved).toMatchObject({ kind: "saved", result: { ruleId: "exc-custom", version: 5 } });
    expect(w.dateExceptions).toHaveLength(1);
    expect(w.dateExceptions[0]).toMatchObject({
      id: "exc-custom",
      kind: "different_hours",
      services: customServices,
      pacingCap: 10,
      source: "manual",
    });

    const ended = await endTonight(
      { venueId: "v", ruleId: "exc-custom", caller: HOST, now: NOW },
      client
    );
    expect(ended).toMatchObject({ kind: "ended", result: { version: 6 } });
    expect(w.dateExceptions[0]).toMatchObject({
      id: "exc-custom",
      kind: "different_hours",
      services: customServices,
      pacingCap: null,
      deletedAt: null,
    });
  });

  it("materializes a use_schedule exception for Tonight pacing and restores use_schedule on endTonight", async () => {
    const w = world();
    w.dateExceptions = [
      {
        id: "exc-sched",
        venueId: "v",
        kind: "use_schedule",
        startsOn: new Date(`${TODAY}T00:00:00.000Z`),
        endsOn: new Date(`${TODAY}T00:00:00.000Z`),
        scheduleId: "ws-hol",
        services: null,
        pacingCap: null,
        bookingOpensAt: null,
        source: "manual",
        holidayKey: null,
        guestMessage: null,
        staffNote: null,
        expiresAt: null,
        deletedAt: null,
      },
    ];
    const { client } = fakeClient(w);

    const saved = await setTonight(
      {
        venueId: "v",
        caller: HOST,
        body: body({ type: "pacing", covers: 8 }, { ruleId: "t-pace" }),
        now: NOW,
      },
      client
    );
    expect(saved).toMatchObject({ kind: "saved", result: { ruleId: "exc-sched", version: 5 } });
    expect(w.dateExceptions[0]).toMatchObject({
      id: "exc-sched",
      kind: "different_hours",
      pacingCap: 8,
      services: {
        version: 1,
        services: [expect.objectContaining({ venueServiceId: "vs-dinner", opensAt: 960 })],
      },
    });

    const ended = await endTonight(
      { venueId: "v", ruleId: "exc-sched", caller: HOST, now: NOW },
      client
    );
    expect(ended).toMatchObject({ kind: "ended", result: { version: 6 } });
    expect(w.dateExceptions[0]).toMatchObject({
      id: "exc-sched",
      kind: "use_schedule",
      scheduleId: "ws-hol",
      deletedAt: null,
    });
  });

  describe("changed more than once in a night", () => {
    const exception = (over: Record<string, unknown>) =>
      ({
        id: "exc",
        venueId: "v",
        startsOn: new Date(`${TODAY}T00:00:00.000Z`),
        endsOn: new Date(`${TODAY}T00:00:00.000Z`),
        services: null,
        pacingCap: null,
        bookingOpensAt: null,
        source: "manual",
        holidayKey: null,
        guestMessage: null,
        staffNote: null,
        expiresAt: null,
        deletedAt: null,
        ...over,
      }) as World["dateExceptions"][number];
    const pace = (w: World, covers: number, ruleId: string) =>
      run(w, body({ type: "pacing", covers }, { expectedVersion: w.version, ruleId }));
    const end = (w: World) =>
      endTonight({ venueId: "v", ruleId: "exc", caller: HOST, now: NOW }, fakeClient(w).client);

    it("restores the special day's own cap, not the first change's", async () => {
      const w = world();
      w.dateExceptions = [exception({ kind: "different_hours", pacingCap: 40 })];
      expect((await pace(w, 20, "t-1")).kind).toBe("saved");
      expect((await pace(w, 10, "t-2")).kind).toBe("saved");
      expect((await end(w)).kind).toBe("ended");
      expect(w.dateExceptions[0]).toMatchObject({ kind: "different_hours", pacingCap: 40 });
    });

    it("restores the special day's named schedule", async () => {
      const w = world();
      w.dateExceptions = [exception({ kind: "use_schedule", scheduleId: "ws-hol" })];
      expect((await pace(w, 20, "t-1")).kind).toBe("saved");
      expect((await pace(w, 10, "t-2")).kind).toBe("saved");
      expect((await end(w)).kind).toBe("ended");
      expect(w.dateExceptions[0]).toMatchObject({ kind: "use_schedule", scheduleId: "ws-hol" });
    });

    it("looks past an undone change to the one still in force", async () => {
      const w = world();
      w.dateExceptions = [exception({ kind: "different_hours", pacingCap: 40 })];
      await pace(w, 20, "t-1");
      await pace(w, 10, "t-2");
      // Undo puts the first change's cap back and marks the second reverted.
      Object.assign(w.changes.at(-1)!, { revertedById: "chg-undo" });
      w.dateExceptions[0]!.pacingCap = 20;

      expect((await pace(w, 15, "t-3")).kind).toBe("saved");
      expect((await end(w)).kind).toBe("ended");
      expect(w.dateExceptions[0]).toMatchObject({ pacingCap: 40 });
    });

    it("restores a cap set by hand after an earlier change ended", async () => {
      const w = world();
      w.dateExceptions = [exception({ kind: "different_hours", pacingCap: 40 })];
      await pace(w, 20, "t-1");
      await end(w);
      w.dateExceptions[0]!.pacingCap = 30;
      expect((await pace(w, 10, "t-2")).kind).toBe("saved");
      expect((await end(w)).kind).toBe("ended");
      expect(w.dateExceptions[0]).toMatchObject({ pacingCap: 30 });
    });
  });

  it("refuses Tonight pacing on a closed DateException with invalid day_closed", async () => {
    const w = world();
    w.dateExceptions = [
      {
        id: "exc-closed",
        venueId: "v",
        kind: "closed",
        startsOn: new Date(`${TODAY}T00:00:00.000Z`),
        endsOn: new Date(`${TODAY}T00:00:00.000Z`),
        services: null,
        pacingCap: null,
        bookingOpensAt: null,
        source: "manual",
        holidayKey: null,
        guestMessage: null,
        staffNote: null,
        expiresAt: null,
        deletedAt: null,
      },
    ];
    const { client } = fakeClient(w);

    const res = await setTonight(
      {
        venueId: "v",
        caller: HOST,
        body: body({ type: "pacing", covers: 8 }, { ruleId: "t-pace" }),
        now: NOW,
      },
      client
    );
    expect(res).toMatchObject({
      kind: "invalid",
      issues: [expect.objectContaining({ code: "day_closed" })],
    });
    expect(w.version).toBe(4);
  });
});

describe("Tonight at the service-day boundary and on a varied week", () => {
  it("turns bookingOpen.online off for tonight and expires on the next service day", async () => {
    const w = world();
    const changes: SetTonightBody["change"][] = [
      { type: "pause_online" },
      { type: "stop_window", from: 1170, to: 1200 },
      { type: "block_tables", tableIds: ["t-1"] },
      { type: "pacing", covers: 10 },
    ];
    for (const [i, change] of changes.entries()) {
      const outcome = await run(w, body(change, { expectedVersion: 4 + i, ruleId: `t-${i}` }));
      expect(outcome.kind).toBe("saved");
    }
    const { client } = fakeClient(w);
    const config = (await getAvailabilityConfigV2("v", NOW, client))!.config;
    const snapshot = { timezone: TZ, config };

    const tonight = resolveDayV2(snapshot, TODAY);
    expect(tonight.closures).toHaveLength(3);
    expect(tonight.pacingCovers).toBe(10);
    expect(tonight.bookingOpen).toEqual({ online: false, phone: true, waitlist: true });

    const nextDay = currentServiceDateV2(snapshot, new Date(Date.parse(MIDNIGHT_AFTER) + 60_000));
    expect(nextDay).toBe("2026-10-26");
    const tomorrow = resolveDayV2(snapshot, nextDay);
    expect(tomorrow.closures).toEqual([]);
    expect(tomorrow.pacingCovers).toBeUndefined();
    expect(tomorrow.bookingOpen).toEqual({ online: true, phone: true, waitlist: true });
  });

  it("judges a Host's pause against the weekday's own hours on a varied week", async () => {
    const MONDAY_NOON = new Date("2026-10-26T19:00:00.000Z");
    const w = world({
      variedWeek: {
        venueServices: [
          { id: "vs-brunch", venueId: "v", name: "Brunch", position: 0, archivedAt: null },
          { id: "vs-dinner", venueId: "v", name: "Dinner", position: 1, archivedAt: null },
        ],
        weeklyScheduleServices: [
          ...[1, 2, 3, 4, 5].map((weekday) => ({
            id: `wss-brunch-${weekday}`,
            venueId: "v",
            weeklyScheduleId: "ws-reg",
            venueServiceId: "vs-brunch",
            weekday,
            opensAt: 660,
            lastSeatingAt: 780,
            closesAt: 840,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
            rules: {},
          })),
          ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            id: `wss-dinner-${weekday}`,
            venueId: "v",
            weeklyScheduleId: "ws-reg",
            venueServiceId: "vs-dinner",
            weekday,
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1380,
            seating: { version: 1, interval: 15 },
            bookingTypes: weekday === 0 ? ["online"] : ["online", "phone"],
            rules: {},
          })),
        ],
      },
    });
    expect(await run(w, body({ type: "pause_online" }))).toEqual({ kind: "forbidden" });
    expect(w.availabilityBlocks).toEqual([]);

    const mondayOutcome = await run(w, body({ type: "pause_online" }), { now: MONDAY_NOON });
    expect(mondayOutcome).toMatchObject({ kind: "saved", result: { serviceDate: "2026-10-26" } });
  });
});

describe("endTonight", () => {
  it("ends a Tonight block, bumps the version, and locks the venue row first", async () => {
    const w = world();
    await run(w, body({ type: "pause_online" }));
    const { client, tx } = fakeClient(w);

    const outcome = await endTonight(
      { venueId: "v", ruleId: "t-new", caller: HOST, now: NOW },
      client
    );

    expect(outcome).toMatchObject({ kind: "ended", result: { version: 6 } });
    expect(w.availabilityBlocks.filter((b) => b["deletedAt"] == null)).toEqual([]);
    const lock = tx.venue.update.mock.invocationCallOrder[0]!;
    const read = tx.weeklySchedule.findMany.mock.invocationCallOrder[0]!;
    expect(lock).toBeLessThan(read);
    expect(w.changes.at(-1)).toMatchObject({
      kind: "tonight_end",
      actorId: "host-1",
      version: 6,
      summary: "Tonight change ended",
      summaryDetail: { code: "tonight_ended" },
    });
  });

  it("rolls the lock's version bump back when the rule is not found", async () => {
    const w = world();
    const { client } = fakeClient(w);

    expect(
      (await endTonight({ venueId: "v", ruleId: "gone", caller: HOST, now: NOW }, client)).kind
    ).toBe("not_found");
    expect(w.version).toBe(4);
  });

  it("does not find a manual block or closed exception", async () => {
    const w = world();
    w.availabilityBlocks = [
      {
        id: "blk-manual",
        venueId: "v",
        targetKind: "venue",
        venueServiceId: null,
        channels: [],
        sectionId: null,
        startsOn: new Date("2026-12-24T00:00:00.000Z"),
        endsOn: new Date("2026-12-24T00:00:00.000Z"),
        repeatWeekdays: [],
        excludedDates: [],
        window: null,
        source: "manual",
        expiresAt: null,
        guestMessage: null,
        staffNote: null,
        deletedAt: null,
      },
    ];
    const { client } = fakeClient(w);

    expect(
      (await endTonight({ venueId: "v", ruleId: "blk-manual", caller: MANAGER, now: NOW }, client))
        .kind
    ).toBe("not_found");
    expect(w.availabilityBlocks).toHaveLength(1);
  });
});
