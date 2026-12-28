import { describe, expect, it, vi } from "vitest";
import type {
  AvailabilityBlock,
  ClosureAlongsideV2,
  ClosureTargetV2,
  CreateClosureV2Body,
  CreateClosuresV2Body,
  DateException,
} from "@mbe/types";
import { STRANDED_ISSUE_DETAIL_MAX } from "@mbe/types";

vi.mock("./database.js", () => ({ prisma: {} }));

const { createClosureV2, createClosuresV2, reopenClosureV2, mayCloseV2 } =
  await import("./closure-command.js");

const NOW = new Date("2026-10-25T19:00:00.000Z"); // Sun Oct 25, noon in Los Angeles
const TZ = "America/Los_Angeles";
const MANAGER = { isManager: true, actorId: "user-1" };
const HOST = { isManager: false, actorId: "host-1" };

interface Res {
  id: string;
  status: string;
  tableId: string;
  date: Date;
  startTime: Date;
  endTime: Date;
  partySize: number;
  guestName: string;
  deposit: { amountCents: number; currency: string; status: string } | null;
}

interface Hold {
  tableId: string;
  startTime: Date;
  endTime: Date;
  expiresAt: Date;
}

const res = (
  id: string,
  date: string,
  startIso: string,
  endIso: string,
  deposit = true,
  tableId = "t-1"
): Res => ({
  id,
  status: "CONFIRMED",
  tableId,
  date: new Date(`${date}T00:00:00.000Z`),
  startTime: new Date(startIso),
  endTime: new Date(endIso),
  partySize: 2,
  guestName: id,
  deposit: deposit ? { amountCents: 4000, currency: "usd", status: "held" } : null,
});

interface World {
  version: number;
  hostEmergencyClose: boolean;
  service: {
    opensAt: number;
    lastSeatingAt: number;
    closesAt: number;
    rules?: { version: 1; bufferMinutes: number };
  };
  reservations: Res[];
  holds: Hold[];
  dateExceptions: Record<string, unknown>[];
  availabilityBlocks: Record<string, unknown>[];
  blockTables: { blockId: string; tableId: string; venueId: string }[];
  changes: {
    id: string;
    actorId: string;
    inverse: unknown;
    kind: string;
    notifiedGuests: boolean;
    summary: string;
    version?: number;
  }[];
  outcomes: Record<string, unknown>[];
  events: { reservationId: string; kind: string; actorId: string }[];
  deposits: { writes: number };
}

function world(patch: Partial<World> = {}): World {
  return {
    version: 4,
    hostEmergencyClose: false,
    service: { opensAt: 1020, lastSeatingAt: 1260, closesAt: 1380 },
    reservations: [
      res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
      res("res-2", "2026-12-24", "2026-12-25T03:30:00.000Z", "2026-12-25T05:00:00.000Z", false),
    ],
    holds: [],
    dateExceptions: [],
    availabilityBlocks: [],
    blockTables: [],
    changes: [],
    outcomes: [],
    events: [],
    deposits: { writes: 0 },
    ...patch,
  };
}

interface Where {
  id: string & { in: string[]; not: string };
  tableId?: string | { in: string[] };
  status: string;
  startTime: { lt: Date };
  endTime: { gt: Date };
  dateExceptionId?: string;
  availabilityBlockId?: string;
  OR?: Array<{
    dateExceptionId?: string;
    availabilityBlockId?: string;
    tableId?: string | { in: string[] };
  }>;
  action: string;
  reservation: { startTime: { gt: Date }; date?: { gte: Date; lte?: Date } };
  inverse: { path: string[]; equals: unknown };
}

interface HoldWhere {
  tableId?: string | { in: string[] };
  OR?: Array<{ tableId?: string | { in: string[] } }>;
  expiresAt: { gt: Date };
  startTime?: { lt: Date };
  endTime?: { gt: Date };
}

function matchesTableId(
  tableId: string,
  where: {
    tableId?: string | { in: string[] };
    OR?: Array<{ tableId?: string | { in: string[] } }>;
  }
): boolean {
  if (typeof where.tableId === "string") return tableId === where.tableId;
  if (where.tableId && "in" in where.tableId) return where.tableId.in.includes(tableId);
  if (Array.isArray(where.OR)) {
    return where.OR.some((branch) => {
      if (typeof branch.tableId === "string") return tableId === branch.tableId;
      if (branch.tableId && "in" in branch.tableId) return branch.tableId.in.includes(tableId);
      return false;
    });
  }
  return true;
}

function hasTableFilter(where: {
  tableId?: string | { in: string[] };
  OR?: Array<{ tableId?: string | { in: string[] } }>;
}): boolean {
  if (where.tableId !== undefined) return true;
  return Array.isArray(where.OR) && where.OR.some((branch) => branch.tableId !== undefined);
}

function reservationDelegate(w: World) {
  return {
    findMany: vi.fn(async ({ where }: { where: Where }) =>
      w.reservations.filter((r) => {
        if (where.id?.in) return where.id.in.includes(r.id);
        if (r.status === "CANCELLED") return false;
        if (!hasTableFilter(where)) return true;
        if (!matchesTableId(r.tableId, where)) return false;
        if (where.id?.not && r.id === where.id.not) return false;
        if (where.startTime && where.endTime) {
          return r.startTime < where.startTime.lt && r.endTime > where.endTime.gt;
        }
        return true;
      })
    ),
    findFirst: vi.fn(async ({ where }: { where: Where }) => {
      const clash = w.reservations.find(
        (r) =>
          r.id !== where.id.not &&
          matchesTableId(r.tableId, where) &&
          r.status !== "CANCELLED" &&
          r.startTime < where.startTime.lt &&
          r.endTime > where.endTime.gt
      );
      return clash ? { id: clash.id } : null;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<Res> }) => {
      const r = w.reservations.find((x) => x.id === where.id && x.status === where.status);
      if (!r) return { count: 0 };
      Object.assign(r, data);
      return { count: 1 };
    }),
  };
}

function matchesOutcomeOwner(o: Record<string, unknown>, where: Where): boolean {
  if (where.dateExceptionId !== undefined) return o.dateExceptionId === where.dateExceptionId;
  if (where.availabilityBlockId !== undefined) {
    return o.availabilityBlockId === where.availabilityBlockId;
  }
  if (Array.isArray(where.OR)) {
    return where.OR.some(
      (branch) =>
        (branch.dateExceptionId !== undefined && o.dateExceptionId === branch.dateExceptionId) ||
        (branch.availabilityBlockId !== undefined &&
          o.availabilityBlockId === branch.availabilityBlockId)
    );
  }
  return true;
}

function outcomeDelegate(w: World) {
  return {
    count: vi.fn(
      async ({ where }: { where: Where }) =>
        w.outcomes.filter((o) => {
          if (!matchesOutcomeOwner(o, where)) return false;
          if (where.action && o.action !== where.action) return false;
          const after = where.reservation?.startTime.gt;
          if (!after) return true;
          const booking = w.reservations.find((r) => r.id === o.reservationId);
          return booking !== undefined && booking.startTime > after;
        }).length
    ),
    createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
      w.outcomes = [
        ...w.outcomes,
        ...data.map((d, i) => ({ id: `o-${w.outcomes.length + i}`, ...d })),
      ];
    }),
    findMany: vi.fn(async ({ where }: { where: Where }) => {
      const mine = w.outcomes.filter((o) => matchesOutcomeOwner(o, where));
      if (!where.action) {
        const dateFilter = where.reservation?.date;
        if (!dateFilter) return mine;
        return mine.filter((o) => {
          const booking = w.reservations.find((r) => r.id === o.reservationId);
          return (
            booking !== undefined &&
            booking.date >= dateFilter.gte &&
            (dateFilter.lte === undefined || booking.date <= dateFilter.lte)
          );
        });
      }
      const { startTime, date } = where.reservation;
      return mine.flatMap((o) => {
        const booking = w.reservations.find((r) => r.id === o.reservationId);
        const inside =
          o.action === where.action &&
          booking !== undefined &&
          booking.startTime > startTime.gt &&
          (!date ||
            (booking.date >= date.gte && (date.lte === undefined || booking.date <= date.lte)));
        return inside ? [{ ...o, reservation: { date: booking.date } }] : [];
      });
    }),
  };
}

function changeDelegate(w: World) {
  return {
    findFirst: vi.fn(async ({ where }: { where: Where }) => {
      const path = where.inverse?.path as string[] | undefined;
      if (!path) return w.changes.at(-1) ?? null;
      const wanted = where.inverse.equals;
      return (
        [...w.changes]
          .reverse()
          .find(
            (c) =>
              (c.inverse as { closure?: Record<string, unknown> }).closure?.[path[1]!] === wanted
          ) ?? null
      );
    }),
    findMany: vi.fn(async ({ where, take }: { where: { version: { gt: number } }; take: number }) =>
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
  };
}

const normServices = (val: unknown) =>
  val && typeof val === "object" && "services" in val ? val : null;

const normWindow = (val: unknown) => (val && typeof val === "object" && "from" in val ? val : null);

function fakeClient(w: World) {
  const tx = {
    $executeRaw: vi.fn(async (..._args: unknown[]) => 0),
    $executeRawUnsafe: vi.fn(async () => 0),
    venueService: {
      findMany: vi.fn(async () => [
        { id: "vs-dinner", venueId: "v", name: "Dinner", position: 0, archivedAt: null },
      ]),
    },
    weeklySchedule: {
      findMany: vi.fn(async () => [
        { id: "sch-1", venueId: "v", name: "Regular", isDefault: true, archivedAt: null },
      ]),
    },
    weeklyScheduleService: {
      findMany: vi.fn(async () =>
        [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          id: `ss-${weekday}`,
          venueId: "v",
          weeklyScheduleId: "sch-1",
          venueServiceId: "vs-dinner",
          weekday,
          ...w.service,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
          rules: w.service.rules ?? {},
        }))
      ),
    },
    dateException: {
      findMany: vi.fn(async () => w.dateExceptions.filter((e) => e["deletedAt"] == null)),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        w.dateExceptions = [
          ...w.dateExceptions,
          { venueId: "v", deletedAt: null, ...data, services: normServices(data["services"]) },
        ];
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const patch = { ...data };
          if ("services" in patch) patch["services"] = normServices(patch["services"]);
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
        w.availabilityBlocks = [
          ...w.availabilityBlocks,
          {
            venueId: "v",
            deletedAt: null,
            repeatWeekdays: [],
            excludedDates: [],
            channels: [],
            ...data,
            window: normWindow(data["window"]),
          },
        ];
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const patch = { ...data };
          if ("window" in patch) patch["window"] = normWindow(patch["window"]);
          w.availabilityBlocks = w.availabilityBlocks.map((b) =>
            b["id"] === where.id ? { ...b, ...patch } : b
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
    table: { findMany: vi.fn(async () => [{ id: "t-1", isActive: true }]) },
    floorPlanSection: { findMany: vi.fn(async () => []) },
    reservation: reservationDelegate(w),
    reservationHold: {
      findMany: vi.fn(async ({ where }: { where: HoldWhere }) =>
        w.holds
          .filter(
            (h) =>
              h.expiresAt > where.expiresAt.gt &&
              matchesTableId(h.tableId, where) &&
              (!where.startTime ||
                !where.endTime ||
                (h.startTime < where.startTime.lt && h.endTime > where.endTime.gt))
          )
          .map((h, i) => ({ ...h, id: `hold-${i}`, partySize: 2 }))
      ),
      findFirst: vi.fn(async ({ where }: { where: HoldWhere }) => {
        const hold = w.holds.find(
          (h) =>
            matchesTableId(h.tableId, where) &&
            h.expiresAt > where.expiresAt.gt &&
            where.startTime !== undefined &&
            where.endTime !== undefined &&
            h.startTime < where.startTime.lt &&
            h.endTime > where.endTime.gt
        );
        return hold ? { id: "hold-1" } : null;
      }),
    },
    reservationTimeUpgradeAuthorization: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    reservationEvent: {
      create: vi.fn(
        async ({ data }: { data: { reservationId: string; kind: string; actorId: string } }) => {
          w.events = [...w.events, data];
        }
      ),
      createMany: vi.fn(
        async ({ data }: { data: { reservationId: string; kind: string; actorId: string }[] }) => {
          w.events = [...w.events, ...data];
          return { count: data.length };
        }
      ),
    },
    deposit: { updateMany: vi.fn(async () => (w.deposits.writes++, { count: 0 })) },
    availabilityChange: changeDelegate(w),
    closureOutcome: outcomeDelegate(w),
  };
  const client = {
    $transaction: vi.fn(async (work: (t: unknown) => Promise<unknown>) => {
      const snapshot = {
        version: w.version,
        reservations: w.reservations.map((r) => ({ ...r })),
        dateExceptions: w.dateExceptions.map((e) => ({ ...e })),
        availabilityBlocks: w.availabilityBlocks.map((b) => ({ ...b })),
        blockTables: [...w.blockTables],
        changes: [...w.changes],
        outcomes: [...w.outcomes],
        events: [...w.events],
      };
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

const closedExc = (patch: Partial<DateException> = {}): DateException =>
  ({
    id: "exc-new",
    kind: "closed",
    source: "manual",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    ...patch,
  }) as DateException;

const excTarget = (patch: Partial<DateException> = {}): ClosureTargetV2 => ({
  kind: "exception",
  exception: closedExc(patch),
});

const venueBlock = (patch: Partial<AvailabilityBlock> = {}): AvailabilityBlock =>
  ({
    id: "blk-new",
    targetKind: "venue",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    repeatWeekdays: [],
    excludedDates: [],
    source: "manual",
    ...patch,
  }) as AvailabilityBlock;

const blockTarget = (patch: Partial<AvailabilityBlock> = {}): ClosureTargetV2 => ({
  kind: "block",
  block: venueBlock(patch),
});

const SHORTENED: ClosureTargetV2 = {
  kind: "exception",
  exception: {
    id: "exc-new",
    kind: "different_hours",
    source: "manual",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    services: {
      version: 1,
      services: [
        {
          venueServiceId: "vs-dinner",
          opensAt: 960,
          lastSeatingAt: 1080,
          closesAt: 1200,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      ],
    },
  },
};

const emptyAlongside = (patch: Partial<ClosureAlongsideV2> = {}): ClosureAlongsideV2 => ({
  upsertExceptions: [],
  removeExceptions: [],
  upsertBlocks: [],
  removeBlocks: [],
  ...patch,
});

const body = (patch: Partial<CreateClosureV2Body> = {}): CreateClosureV2Body => ({
  expectedVersion: 4,
  target: excTarget(),
  decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" }],
  ...patch,
});

const run = async (
  w: World,
  b: CreateClosureV2Body,
  opts: { key?: string; caller?: typeof MANAGER; now?: Date } = {}
) => {
  const { client, tx } = fakeClient(w);
  const outcome = await createClosureV2(
    {
      venueId: "v",
      caller: opts.caller ?? MANAGER,
      body: b,
      idempotencyKey: opts.key ?? "key-1",
      now: opts.now ?? NOW,
    },
    client
  );
  return { outcome, tx };
};

const active = (w: World) => w.reservations.filter((r) => r.status !== "CANCELLED");

const storedExc = (id: string, startsOn: string, endsOn: string, patch: object = {}) => ({
  id,
  venueId: "v",
  kind: "closed",
  source: "manual",
  startsOn: new Date(`${startsOn}T00:00:00.000Z`),
  endsOn: new Date(`${endsOn}T00:00:00.000Z`),
  scheduleId: null,
  services: null,
  pacingCap: null,
  bookingOpensAt: null,
  holidayKey: null,
  guestMessage: null,
  staffNote: null,
  expiresAt: null,
  deletedAt: null,
  ...patch,
});

const storedBlock = (id: string, startsOn: string, endsOn: string | null, patch: object = {}) => ({
  id,
  venueId: "v",
  targetKind: "venue",
  venueServiceId: null,
  channels: [],
  sectionId: null,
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
  ...patch,
});

describe("createClosureV2", () => {
  it("cancels the group in the transaction, with events, leaving the deposit held for the refund job", async () => {
    const w = world();
    const { outcome, tx } = await run(w, body());

    expect(outcome).toMatchObject({
      kind: "saved",
      result: {
        ruleId: "exc-new",
        version: 5,
        outcomes: { cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 },
      },
      postCommit: { venueId: "v", ruleId: "exc-new", carried: [], refunds: true, givenBack: null },
    });
    expect(w.reservations.map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect(w.events).toEqual([
      expect.objectContaining({ reservationId: "res-1", kind: "cancelled", actorId: "user-1" }),
      expect.objectContaining({ reservationId: "res-2", kind: "cancelled", actorId: "user-1" }),
    ]);
    const rows = tx.closureOutcome.createMany.mock.calls[0]![0].data;
    expect(rows).toEqual([
      expect.objectContaining({
        dateExceptionId: "exc-new",
        availabilityBlockId: null,
        reservationId: "res-1",
        action: "cancel",
        refund: "pending",
      }),
      expect.objectContaining({
        dateExceptionId: "exc-new",
        availabilityBlockId: null,
        reservationId: "res-2",
        action: "cancel",
        refund: "none",
      }),
    ]);
    expect(w.deposits.writes).toBe(0);
    expect(w.changes[0]).toMatchObject({
      kind: "closure",
      notifiedGuests: true,
      version: 5,
      summary: expect.stringMatching(/^Closure saved for 2026-12-24: 2 cancelled/),
      summaryDetail: {
        code: "closure_saved",
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        cancelled: 2,
        moved: 0,
        kept: 0,
      },
    });
  });

  it("keeps and notifies without touching the reservations", async () => {
    const w = world();
    const { outcome } = await run(
      w,
      body({ decisions: [{ groupKey: "2026-12-24:closed", action: "keep_notify" }] })
    );
    expect(outcome).toMatchObject({
      kind: "saved",
      result: { outcomes: { keep_notify: 2 } },
      postCommit: { refunds: false },
    });
    expect(active(w)).toHaveLength(2);
    expect(w.events).toEqual([]);
  });

  it("owes no post-commit work for a save that affected no booking", async () => {
    const { outcome } = await run(world({ reservations: [] }), body({ decisions: [] }));
    expect(outcome).toMatchObject({ kind: "saved", postCommit: null });
  });

  it("keeps silently only with the acknowledgement, recording who and notifying nobody", async () => {
    const refused = await run(
      world(),
      body({ decisions: [{ groupKey: "2026-12-24:closed", action: "keep_silent" }] })
    );
    expect(refused.outcome).toEqual({
      kind: "decision_required",
      groupKeys: ["2026-12-24:closed"],
    });

    const w = world();
    const { outcome, tx } = await run(
      w,
      body({
        decisions: [{ groupKey: "2026-12-24:closed", action: "keep_silent", acknowledged: true }],
      })
    );
    expect(outcome.kind).toBe("saved");
    expect(tx.closureOutcome.createMany.mock.calls[0]![0].data[0]).toMatchObject({
      action: "keep_silent",
      acknowledgedBy: "user-1",
    });
    expect(w.changes[0]!.notifiedGuests).toBe(false);
  });

  it("moves a shortened group to the nearest open time, with an event", async () => {
    const w = world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
      ],
    });
    const { outcome, tx } = await run(
      w,
      body({ target: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
    );

    expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { move: 1 } } });
    expect(tx.closureOutcome.createMany.mock.calls[0]![0].data[0]).toMatchObject({
      action: "move",
      movedTo: new Date("2026-12-25T02:00:00.000Z"), // 6:00 PM in Los Angeles
    });
    expect(w.reservations[0]).toMatchObject({
      startTime: new Date("2026-12-25T02:00:00.000Z"),
      endTime: new Date("2026-12-25T03:30:00.000Z"),
    });
    expect(w.events).toEqual([expect.objectContaining({ kind: "moved" })]);
  });

  it("refuses the whole request when a move lands on a taken table, saving nothing", async () => {
    const w = world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
        res("res-9", "2026-12-24", "2026-12-25T01:30:00.000Z", "2026-12-25T03:00:00.000Z", false),
      ],
    });
    const { outcome } = await run(
      w,
      body({ target: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
    );

    expect(outcome).toEqual({ kind: "move_unavailable", reservationIds: ["res-1"] });
    expect(w.version).toBe(4);
    expect(w.dateExceptions).toHaveLength(0);
    expect(w.outcomes).toHaveLength(0);
    expect(w.events).toHaveLength(0);
    expect(w.reservations[0]!.startTime).toEqual(new Date("2026-12-25T03:00:00.000Z"));
  });

  it("never moves a booking into the past", async () => {
    const closeEarly: ClosureTargetV2 = {
      kind: "exception",
      exception: {
        id: "exc-new",
        kind: "different_hours",
        source: "manual",
        startsOn: "2026-10-25",
        endsOn: "2026-10-25",
        services: {
          version: 1,
          services: [
            {
              venueServiceId: "vs-dinner",
              opensAt: 1020,
              lastSeatingAt: 1260,
              closesAt: 1260,
              seating: { version: 1, interval: 15 },
              bookingTypes: ["online", "phone"],
            },
          ],
        },
      },
    };
    const w = world({
      reservations: [
        res("res-1", "2026-10-25", "2026-10-26T03:00:00.000Z", "2026-10-26T05:00:00.000Z"),
      ],
    });
    const { outcome } = await run(
      w,
      body({
        target: closeEarly,
        decisions: [{ groupKey: "2026-10-25:shortened", action: "move" }],
      }),
      { now: new Date("2026-10-26T02:45:00.000Z") }
    );
    expect(outcome).toEqual({ kind: "move_unavailable", reservationIds: ["res-1"] });
    expect(w.reservations[0]!.startTime).toEqual(new Date("2026-10-26T03:00:00.000Z"));
  });

  it("moves a booking out of a closure window block so it ends where the window starts", async () => {
    const w = world({
      service: { opensAt: 1020, lastSeatingAt: 1350, closesAt: 1380 },
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T06:15:00.000Z", "2026-12-25T07:45:00.000Z"),
      ],
    });
    const { outcome } = await run(
      w,
      body({
        target: blockTarget({ window: { version: 1, from: 1320, to: 1380 } }),
        decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }],
      })
    );
    expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { move: 1 } } });
    expect(w.reservations[0]).toMatchObject({
      startTime: new Date("2026-12-25T04:30:00.000Z"),
      endTime: new Date("2026-12-25T06:00:00.000Z"),
    });
  });

  it.each(["booking", "hold"] as const)(
    "refuses a move inside a %s's seating buffer on save",
    async (occupant) => {
      const moved = res("moving", "2026-12-24", "2026-12-25T04:00:00Z", "2026-12-25T05:00:00Z");
      const kept = res("kept", "2026-12-24", "2026-12-25T01:46:00Z", "2026-12-25T02:46:00Z");
      const w = world({
        service: {
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1380,
          rules: { version: 1, bufferMinutes: 15 },
        },
        reservations: occupant === "booking" ? [moved, kept] : [moved],
        holds:
          occupant === "hold" ? [{ ...kept, expiresAt: new Date("2099-01-01T00:00:00Z") }] : [],
      });
      const { outcome } = await run(
        w,
        body({
          target: blockTarget({ window: { version: 1, from: 1200, to: 1380 } }),
          decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }],
        })
      );
      expect(outcome).toEqual({ kind: "move_unavailable", reservationIds: ["moving"] });
      expect(w.version).toBe(4);
      expect(w.outcomes).toEqual([]);
      expect(w.reservations[0]!.startTime).toEqual(new Date("2026-12-25T04:00:00Z"));
    }
  );

  it("takes the table's advisory lock before a move's clash check", async () => {
    const w = world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
      ],
    });
    const { outcome, tx } = await run(
      w,
      body({ target: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
    );
    expect(outcome).toMatchObject({ kind: "saved" });
    const lockCall = tx.$executeRaw.mock.calls.findIndex((c) =>
      JSON.stringify(c[0]).includes("pg_advisory_xact_lock")
    );
    expect(lockCall).toBeGreaterThanOrEqual(0);
    expect(tx.$executeRaw.mock.invocationCallOrder[lockCall]!).toBeLessThan(
      tx.reservation.findFirst.mock.invocationCallOrder[0]!
    );
  });

  it("refuses a move onto a table held for another guest, saving nothing", async () => {
    const w = world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
      ],
      holds: [
        {
          tableId: "t-1",
          startTime: new Date("2026-12-25T02:30:00.000Z"),
          endTime: new Date("2026-12-25T03:15:00.000Z"),
          expiresAt: new Date("2099-01-01T00:00:00.000Z"),
        },
      ],
    });
    const { outcome } = await run(
      w,
      body({ target: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
    );
    expect(outcome).toEqual({ kind: "move_unavailable", reservationIds: ["res-1"] });
    expect(w.version).toBe(4);
    expect(w.outcomes).toHaveLength(0);
    expect(w.events).toHaveLength(0);
  });

  it("refuses a move on a closed day", async () => {
    const { outcome } = await run(
      world(),
      body({ decisions: [{ groupKey: "2026-12-24:closed", action: "move" }] })
    );
    expect(outcome).toEqual({ kind: "invalid_decision", groupKeys: ["2026-12-24:closed"] });
  });

  it("saves nothing when a group has no decision", async () => {
    const w = world();
    const { outcome } = await run(w, body({ decisions: [] }));
    expect(outcome).toEqual({ kind: "decision_required", groupKeys: ["2026-12-24:closed"] });
    expect(w.version).toBe(4);
    expect(w.dateExceptions).toHaveLength(0);
    expect(w.outcomes).toHaveLength(0);
  });

  it("replays the same key to the stored result and post-commit work, changing nothing", async () => {
    const w = world();
    const first = await run(w, body());
    const events = w.events.length;
    const second = await run(w, body());

    expect(second.outcome).toEqual(first.outcome);
    expect(second.outcome).toMatchObject({ postCommit: { ruleId: "exc-new", refunds: true } });
    expect(w.version).toBe(5);
    expect(w.dateExceptions).toHaveLength(1);
    expect(w.outcomes).toHaveLength(2);
    expect(w.events).toHaveLength(events);
  });

  it("refuses a key reused for a different closure", async () => {
    const w = world();
    await run(w, body());
    const { outcome } = await run(w, body({ target: excTarget({ id: "exc-other" }) }));
    expect(outcome).toEqual({ kind: "key_reused" });
  });

  it("closes a date again after the first closure was reverted, under a fresh rule id", async () => {
    const w = world();
    const silent = [
      { groupKey: "2026-12-24:closed", action: "keep_silent" as const, acknowledged: true },
    ];
    expect((await run(w, body({ decisions: silent }))).outcome.kind).toBe("saved");

    w.dateExceptions = [];
    w.version += 1;

    const again = await run(
      w,
      body({ expectedVersion: 6, target: excTarget({ id: "exc-again" }), decisions: silent }),
      { key: "key-2" }
    );
    expect(again.outcome.kind).toBe("saved");
    expect(w.dateExceptions).toHaveLength(1);
    expect(w.outcomes.filter((o) => o.dateExceptionId === "exc-new")).toHaveLength(2);
    expect(w.outcomes.filter((o) => o.dateExceptionId === "exc-again")).toHaveLength(2);
  });

  it("refuses the same rule id again under a new key as closure_exists", async () => {
    const w = world();
    await run(w, body());
    const { outcome } = await run(w, body({ expectedVersion: 5 }), { key: "key-2" });
    expect(outcome).toEqual({ kind: "closure_exists" });
    expect(w.version).toBe(5);
  });

  it("refuses the same rule id under a new key when the day had no bookings", async () => {
    const w = world({ reservations: [] });
    expect((await run(w, body({ decisions: [] }))).outcome.kind).toBe("saved");
    const { outcome } = await run(w, body({ expectedVersion: 5, decisions: [] }), {
      key: "key-2",
    });
    expect(outcome).toEqual({ kind: "closure_exists" });
  });

  it("answers a stale version with version_conflict", async () => {
    const w = world({ version: 7 });
    const { outcome } = await run(w, body({ expectedVersion: 4 }));
    expect(outcome.kind).toBe("version_conflict");
    expect(w.dateExceptions).toHaveLength(0);
  });

  describe("editing a range exception with alongside", () => {
    const readRange = excTarget({ id: "c1", startsOn: "2026-12-24", endsOn: "2026-12-26" });
    const grow = (patch: Partial<CreateClosureV2Body> = {}): CreateClosureV2Body =>
      body({
        target: excTarget({ id: "c2", startsOn: "2026-12-24", endsOn: "2026-12-28" }),
        alongside: emptyAlongside({ removeExceptions: ["c1"], replaces: readRange }),
        decisions: [],
        ...patch,
      });
    const onDec = (id: string, date: string) => {
      const next = new Date(Date.parse(`${date}T03:00:00.000Z`) + 86_400_000).toISOString();
      return res(id, date, next, next.replace("03:00", "04:30"));
    };
    const edited = (reservations: Res[] = []): World =>
      world({ dateExceptions: [storedExc("c1", "2026-12-24", "2026-12-26")], reservations });

    it("asks only about the booking on the added date, then saves", async () => {
      const w = edited([onDec("kept-date", "2026-12-25"), onDec("new-date", "2026-12-27")]);
      expect((await run(w, grow())).outcome).toEqual({
        kind: "decision_required",
        groupKeys: ["2026-12-27:closed"],
      });
      expect(w.version).toBe(4);

      const { outcome } = await run(
        w,
        grow({ decisions: [{ groupKey: "2026-12-27:closed", action: "cancel" }] })
      );
      expect(outcome).toMatchObject({
        kind: "saved",
        result: { ruleId: "c2", outcomes: { cancel: 1 } },
      });
      expect(w.reservations.map((r) => [r.id, r.status])).toEqual([
        ["kept-date", "CONFIRMED"],
        ["new-date", "CANCELLED"],
      ]);
    });

    it("carries outcomes onto the edited exception and leaves them out of postCommit", async () => {
      const w = edited([onDec("kept-date", "2026-12-25"), onDec("new-date", "2026-12-27")]);
      w.outcomes = [
        {
          id: "o-old",
          dateExceptionId: "c1",
          availabilityBlockId: null,
          reservationId: "kept-date",
          action: "cancel",
        },
      ];
      const { outcome } = await run(
        w,
        grow({ decisions: [{ groupKey: "2026-12-27:closed", action: "cancel" }] })
      );
      expect(outcome).toMatchObject({
        kind: "saved",
        postCommit: { ruleId: "c2", carried: ["o-old"], refunds: true, givenBack: null },
      });
    });

    it("records given-back guests when shortening with tellGivenBackGuests=true", async () => {
      const w = edited([
        onDec("kept", "2026-12-24"),
        onDec("told-25", "2026-12-25"),
        onDec("told-26", "2026-12-26"),
      ]);
      w.outcomes = [
        {
          id: "o-kept",
          dateExceptionId: "c1",
          availabilityBlockId: null,
          reservationId: "kept",
          action: "cancel",
        },
        {
          id: "o-25",
          dateExceptionId: "c1",
          availabilityBlockId: null,
          reservationId: "told-25",
          action: "cancel",
        },
        {
          id: "o-26",
          dateExceptionId: "c1",
          availabilityBlockId: null,
          reservationId: "told-26",
          action: "keep_silent",
        },
      ];
      const shrink = grow({
        target: excTarget({ id: "c2", startsOn: "2026-12-24", endsOn: "2026-12-24" }),
        tellGivenBackGuests: true,
      });
      const { outcome } = await run(w, shrink);
      expect(outcome).toMatchObject({
        kind: "saved",
        result: { givenBackNotified: 1 },
        postCommit: {
          ruleId: "c2",
          givenBack: { ruleId: "c1", outcomeIds: ["o-25"], from: "2026-12-25" },
        },
      });
      expect(w.changes[0]!.notifiedGuests).toBe(true);
    });

    it("tells the guests of a closed day that becomes special hours, on the closure they knew (#14263)", async () => {
      const w = edited([onDec("told", "2026-12-25")]);
      w.outcomes = [
        {
          id: "o-told",
          dateExceptionId: "c1",
          availabilityBlockId: null,
          reservationId: "told",
          action: "cancel",
        },
      ];
      const { outcome } = await run(
        w,
        grow({
          target: {
            kind: "exception",
            exception: {
              id: "c2",
              kind: "different_hours",
              startsOn: "2026-12-24",
              endsOn: "2026-12-26",
              source: "manual",
              services: {
                version: 1,
                services: [
                  {
                    venueServiceId: "vs-dinner",
                    opensAt: 1020,
                    lastSeatingAt: 1260,
                    closesAt: 1380,
                    seating: { version: 1, interval: 15 },
                    bookingTypes: ["online", "phone"],
                  },
                ],
              },
            },
          },
          tellGivenBackGuests: true,
        })
      );
      expect(outcome).toMatchObject({
        kind: "saved",
        result: { givenBackNotified: 1 },
        postCommit: { givenBack: { ruleId: "c1", outcomeIds: ["o-told"], from: "2026-12-25" } },
      });
      // The notice reads its guests off the removed closure, so the outcome must still sit there.
      expect(w.outcomes[0]).toMatchObject({ dateExceptionId: "c1" });
    });

    describe("an exception whose late hours hold a booking (#14259)", () => {
      const late = (id: string, startsOn: string, endsOn: string, guestMessage?: string) => ({
        id,
        kind: "different_hours" as const,
        startsOn,
        endsOn,
        source: "manual" as const,
        ...(guestMessage ? { guestMessage } : {}),
        services: {
          version: 1 as const,
          services: [
            {
              venueServiceId: "vs-dinner",
              opensAt: 1020,
              lastSeatingAt: 1500,
              closesAt: 1560,
              seating: { version: 1 as const, interval: 15 },
              bookingTypes: ["online" as const, "phone" as const],
            },
          ],
        },
      });
      const withLateBooking = () => {
        const w = world();
        w.dateExceptions = [
          storedExc("e1", "2026-12-24", "2026-12-25", {
            kind: "different_hours",
            services: late("e1", "2026-12-24", "2026-12-25").services,
          }),
        ];
        w.reservations = [
          res("res-late", "2026-12-24", "2026-12-25T08:30:00.000Z", "2026-12-25T10:00:00.000Z"),
        ];
        return w;
      };
      const edit = (exception: ReturnType<typeof late>) =>
        body({
          target: { kind: "exception", exception },
          alongside: emptyAlongside({
            removeExceptions: ["e1"],
            replaces: { kind: "exception", exception: late("e1", "2026-12-24", "2026-12-25") },
          }),
          decisions: [],
        });

      it("saves an edit that keeps those hours", async () => {
        const { outcome } = await run(
          withLateBooking(),
          edit(late("e2", "2026-12-24", "2026-12-25", "Late night!"))
        );
        expect(outcome).toMatchObject({ kind: "saved", result: { ruleId: "e2" } });
      });

      it("still refuses an edit that drops the booking's date", async () => {
        const { outcome } = await run(
          withLateBooking(),
          edit(late("e2", "2026-12-25", "2026-12-25"))
        );
        expect(outcome).toMatchObject({
          kind: "invalid",
          issues: [
            expect.objectContaining({
              code: "strands_booking",
              message: expect.stringContaining("move or cancel the booking"),
            }),
          ],
        });
      });
    });

    it("refuses with version_conflict when a teammate changed the replaced exception", async () => {
      const w = world({
        dateExceptions: [storedExc("c1", "2026-12-24", "2026-12-30")],
        reservations: [],
      });
      const { outcome } = await run(w, grow());
      expect(outcome.kind).toBe("version_conflict");
      expect(w.version).toBe(4);
    });

    it("is a Manager's change", async () => {
      expect((await run(edited(), grow(), { caller: HOST })).outcome).toEqual({
        kind: "forbidden",
      });
    });
  });

  describe("Host emergency limits", () => {
    const today = excTarget({ id: "exc-tonight", startsOn: "2026-10-25", endsOn: "2026-10-25" });

    it("allows today's closed exception when the grant is on", async () => {
      const w = world({ hostEmergencyClose: true, reservations: [] });
      expect(
        (await run(w, body({ target: today, decisions: [] }), { caller: HOST })).outcome.kind
      ).toBe("saved");
    });

    it.each([
      ["the grant is off", false, today],
      ["it is another date", true, excTarget({ startsOn: "2026-10-26", endsOn: "2026-10-26" })],
      [
        "it targets one service",
        true,
        blockTarget({
          id: "blk-svc",
          targetKind: "service",
          venueServiceId: "vs-dinner",
          startsOn: "2026-10-25",
          endsOn: "2026-10-25",
        }),
      ],
      [
        "it is a time window",
        true,
        blockTarget({
          id: "blk-win",
          startsOn: "2026-10-25",
          endsOn: "2026-10-25",
          window: { version: 1, from: 1200, to: 1260 },
        }),
      ],
    ])("refuses a Host when %s", async (_why, grant, target) => {
      const w = world({ hostEmergencyClose: grant as boolean, reservations: [] });
      const { outcome } = await run(w, body({ target: target as ClosureTargetV2, decisions: [] }), {
        caller: HOST,
      });
      expect(outcome).toEqual({ kind: "forbidden" });
      expect(w.version).toBe(4);
    });

    it("lets the Host who saved the close replay it after the day has passed, and no other Host", async () => {
      const w = world({ hostEmergencyClose: true, reservations: [] });
      const first = await run(w, body({ target: today, decisions: [] }), { caller: HOST });
      const nextWeek = new Date("2026-11-02T19:00:00.000Z");

      expect(
        (await run(w, body({ target: today, decisions: [] }), { caller: HOST, now: nextWeek }))
          .outcome
      ).toEqual(first.outcome);
      expect(
        (
          await run(w, body({ target: today, decisions: [] }), {
            caller: { isManager: false, actorId: "host-2" },
            now: nextWeek,
          })
        ).outcome
      ).toEqual({ kind: "forbidden" });
    });
  });
});

describe("createClosuresV2 (several dates in one save)", () => {
  const christmas = excTarget({ id: "exc-25", startsOn: "2026-12-25", endsOn: "2026-12-25" });
  const twoDays = () =>
    world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
        res("res-3", "2026-12-25", "2026-12-26T03:00:00.000Z", "2026-12-26T04:30:00.000Z", false),
      ],
    });
  const items: CreateClosuresV2Body["items"] = [
    {
      target: excTarget(),
      decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" }],
    },
    {
      target: christmas,
      decisions: [{ groupKey: "2026-12-25:closed", action: "keep_notify" }],
    },
  ];
  const runBatch = (
    w: World,
    batch: CreateClosuresV2Body["items"],
    opts: { key?: string; caller?: typeof MANAGER } = {}
  ) => {
    const { client } = fakeClient(w);
    return createClosuresV2(
      {
        venueId: "v",
        caller: opts.caller ?? MANAGER,
        body: { expectedVersion: 4, items: batch },
        idempotencyKey: opts.key ?? "batch-1",
        now: NOW,
      },
      client
    );
  };

  it("saves every closure in one transaction, each with its own result and audit row", async () => {
    const w = twoDays();
    const outcome = await runBatch(w, items);

    expect(outcome).toMatchObject({
      kind: "saved",
      result: {
        version: 6,
        results: [
          { ruleId: "exc-new", version: 5, outcomes: { cancel: 1 } },
          { ruleId: "exc-25", version: 6, outcomes: { keep_notify: 1 } },
        ],
      },
      postCommit: [
        { ruleId: "exc-new", refunds: true },
        { ruleId: "exc-25", refunds: false },
      ],
    });
    expect(w.dateExceptions).toHaveLength(2);
    expect(w.changes).toHaveLength(2);
    expect(w.reservations.map((r) => r.status)).toEqual(["CANCELLED", "CONFIRMED"]);
  });

  it("saves none when a later item lacks a decision", async () => {
    const w = twoDays();
    expect(await runBatch(w, [items[0]!, { target: christmas, decisions: [] }])).toEqual({
      kind: "decision_required",
      groupKeys: ["2026-12-25:closed"],
    });
    expect(w.version).toBe(4);
    expect(w.dateExceptions).toHaveLength(0);
    expect(w.outcomes).toHaveLength(0);
  });

  it("replays the same key, refuses a Host, refuses duplicate ids and key reuse", async () => {
    const w = twoDays();
    expect(await runBatch(w, items, { caller: HOST })).toEqual({ kind: "forbidden" });
    expect(await runBatch(w, [items[0]!, items[0]!])).toEqual({ kind: "closure_exists" });

    const first = await runBatch(w, items);
    expect(await runBatch(w, items)).toEqual(first);
    expect(await runBatch(w, [items[0]!])).toEqual({ kind: "key_reused" });
    expect(w.version).toBe(6);
  });

  it("decides different_hours beside a closed exception", async () => {
    const w = twoDays();
    const outcome = await runBatch(w, [
      {
        target: SHORTENED,
        decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }],
      },
      {
        target: christmas,
        decisions: [{ groupKey: "2026-12-25:closed", action: "cancel" }],
      },
    ]);
    expect(outcome).toMatchObject({
      kind: "saved",
      result: { results: [{ outcomes: { move: 1 } }, { outcomes: { cancel: 1 } }] },
    });
    expect(w.reservations.map((r) => r.status)).toEqual(["CONFIRMED", "CANCELLED"]);
  });
});

describe("mayCloseV2", () => {
  it("lets a Manager preview anything and a Host only today's emergency close", async () => {
    const { client } = fakeClient(world({ hostEmergencyClose: true }));
    const today = excTarget({ startsOn: "2026-10-25", endsOn: "2026-10-25" });
    expect(await mayCloseV2("v", true, excTarget(), NOW, client)).toBe(true);
    expect(await mayCloseV2("v", false, today, NOW, client)).toBe(true);
    expect(await mayCloseV2("v", false, excTarget(), NOW, client)).toBe(false);
  });
});

describe("reopenClosureV2", () => {
  const reopen = (w: World, caller = MANAGER, ruleId = "exc-new", seen?: ClosureTargetV2) => {
    const { client, tx } = fakeClient(w);
    return reopenClosureV2(
      { venueId: "v", ruleId, caller, tellCancelledGuests: true, now: NOW, seen },
      client
    ).then((outcome) => ({ outcome, tx }));
  };

  it("soft-deletes the exception and bumps the version, leaving cancelled guests cancelled", async () => {
    const w = world();
    await run(w, body());

    const { outcome } = await reopen(w);

    expect(outcome).toMatchObject({ kind: "reopened", result: { changeId: expect.any(String) } });
    expect(w.dateExceptions.filter((e) => e["deletedAt"] == null)).toHaveLength(0);
    expect(active(w)).toHaveLength(0);
    expect(w.changes.at(-1)).toMatchObject({
      kind: "reopen",
      notifiedGuests: true,
      version: w.version,
      summary: "Closure reopened (2026-12-24)",
      summaryDetail: { code: "closure_reopened", startsOn: "2026-12-24", endsOn: "2026-12-24" },
    });
  });

  it("refuses as version_conflict when a teammate modified the exception since seen", async () => {
    const w = world({ version: 6 });
    w.dateExceptions = [storedExc("exc-new", "2026-12-24", "2026-12-31")];

    const { outcome } = await reopen(w, MANAGER, "exc-new", excTarget());
    expect(outcome).toMatchObject({ kind: "version_conflict", currentVersion: 6 });
    expect(w.dateExceptions).toHaveLength(1);
  });

  it("reports stillClosed when another block also closes the date", async () => {
    const w = world();
    await run(w, body());
    w.availabilityBlocks = [storedBlock("other", "2026-12-24", "2026-12-24")];

    const { outcome } = await reopen(w);
    expect(outcome).toMatchObject({
      kind: "reopened",
      result: {
        notified: 0,
        stillClosed: {
          everyDate: true,
          by: [{ ruleId: "other", targetKind: "venue", dates: ["2026-12-24"] }],
        },
      },
      notice: null,
    });
  });

  it("refuses to remove a late different_hours exception when doing so would strand an overnight booking", async () => {
    const w = world();
    w.dateExceptions = [
      storedExc("e1", "2026-12-24", "2026-12-24", {
        kind: "different_hours",
        services: {
          version: 1,
          services: [
            {
              venueServiceId: "vs-dinner",
              opensAt: 1020,
              lastSeatingAt: 1500,
              closesAt: 1560,
              seating: { version: 1, interval: 15 },
              bookingTypes: ["online", "phone"],
            },
          ],
        },
      }),
    ];
    w.reservations = [
      res("res-late", "2026-12-24", "2026-12-25T08:30:00.000Z", "2026-12-25T10:00:00.000Z"),
    ];
    const { outcome } = await reopen(w, MANAGER, "e1");
    expect(outcome).toMatchObject({
      kind: "invalid",
      issues: [
        expect.objectContaining({
          path: "reservations.res-late",
          code: "strands_booking",
          reservation: expect.objectContaining({ id: "res-late" }),
        }),
      ],
    });
  });

  it("caps detailed stranded reservation payloads at STRANDED_ISSUE_DETAIL_MAX", async () => {
    const w = world();
    w.dateExceptions = [
      storedExc("e1", "2026-12-24", "2026-12-24", {
        kind: "different_hours",
        services: {
          version: 1,
          services: [
            {
              venueServiceId: "vs-dinner",
              opensAt: 1020,
              lastSeatingAt: 1500,
              closesAt: 1560,
              seating: { version: 1, interval: 15 },
              bookingTypes: ["online", "phone"],
            },
          ],
        },
      }),
    ];
    const total = STRANDED_ISSUE_DETAIL_MAX + 3;
    w.reservations = Array.from({ length: total }, (_, i) =>
      res(`res-${i}`, "2026-12-24", "2026-12-25T08:30:00.000Z", "2026-12-25T10:00:00.000Z")
    );
    const { outcome } = await reopen(w, MANAGER, "e1");
    expect(outcome.kind).toBe("invalid");
    const issues = (outcome as { issues: { reservation?: unknown }[] }).issues;
    expect(issues).toHaveLength(total);
    expect(issues.filter((i) => i.reservation !== undefined)).toHaveLength(
      STRANDED_ISSUE_DETAIL_MAX
    );
  });

  it("counts only upcoming cancelled guests on reopen notice", async () => {
    const w = world();
    await run(w, body());
    w.reservations = w.reservations.map((r) =>
      r.id === "res-2" ? { ...r, startTime: new Date("2026-10-20T01:00:00.000Z") } : r
    );
    const { outcome } = await reopen(w);
    expect(outcome).toMatchObject({ kind: "reopened", result: { notified: 1 } });
    expect(w.changes.at(-1)).toMatchObject({ kind: "reopen", notifiedGuests: true });
  });

  it("is not found for an unknown rule or a Tonight block", async () => {
    const w = world();
    w.availabilityBlocks = [
      storedBlock("t-1", "2026-10-25", "2026-10-25", {
        source: "tonight",
        window: { version: 1, from: 1300, to: 2880 },
      }),
    ];
    expect((await reopen(w, MANAGER, "t-1")).outcome).toEqual({ kind: "not_found" });
    expect((await reopen(world(), MANAGER, "nope")).outcome).toEqual({ kind: "not_found" });
  });

  it("lets a Host reopen only the emergency close they made", async () => {
    const w = world({ hostEmergencyClose: true, reservations: [] });
    const today = excTarget({ id: "exc-new", startsOn: "2026-10-25", endsOn: "2026-10-25" });
    await run(w, body({ target: today, decisions: [] }), { caller: HOST });

    expect((await reopen(w, { isManager: false, actorId: "host-2" })).outcome).toEqual({
      kind: "forbidden",
    });
    expect((await reopen(w, HOST)).outcome.kind).toBe("reopened");
  });
});

describe("createClosureV2 for a Tonight close-early", () => {
  const closeEarly = (
    windowFrom = 1260,
    patch: Partial<AvailabilityBlock> = {}
  ): ClosureTargetV2 => ({
    kind: "block",
    block: venueBlock({
      id: "t-new",
      source: "tonight",
      startsOn: "2026-10-25",
      endsOn: "2026-10-25",
      window: { version: 1, from: windowFrom, to: 2880 },
      expiresAt: "2026-10-26T07:00:00.000Z",
      ...patch,
    }),
  });
  const tonightWorld = () =>
    world({
      reservations: [
        res("res-t", "2026-10-25", "2026-10-26T04:30:00.000Z", "2026-10-26T06:00:00.000Z"),
      ],
    });
  const tonightBody = (patch: Partial<CreateClosureV2Body> = {}): CreateClosureV2Body =>
    body({
      target: closeEarly(),
      decisions: [{ groupKey: "2026-10-25:shortened", action: "cancel" }],
      ...patch,
    });

  it("lets a Host close early tonight without the emergency grant and cancels the late booking", async () => {
    const w = tonightWorld();
    const { outcome } = await run(w, tonightBody(), { caller: HOST, key: "tonight:t-new" });

    expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { cancel: 1 } } });
    expect(w.reservations[0]!.status).toBe("CANCELLED");
    expect(w.changes[0]).toMatchObject({
      summary: expect.stringMatching(/^Closing early 2026-10-25/),
      summaryDetail: { code: "close_early_saved", startsOn: "2026-10-25", cancelled: 1 },
    });
  });

  it("refuses a Host closing the entire night without the emergency grant", async () => {
    const w = tonightWorld();
    const { outcome } = await run(w, tonightBody({ target: closeEarly(0) }), {
      caller: HOST,
      key: "tonight:t-new",
    });
    expect(outcome).toEqual({ kind: "forbidden" });
    expect(w.reservations[0]!.status).toBe("CONFIRMED");
  });

  it("refuses a Host a close-early dated another day", async () => {
    const w = tonightWorld();
    const { outcome } = await run(
      w,
      tonightBody({ target: closeEarly(1260, { startsOn: "2026-10-27", endsOn: "2026-10-27" }) }),
      { caller: HOST, key: "tonight:t-new" }
    );
    expect(outcome).toEqual({ kind: "forbidden" });
  });
});
