import { describe, expect, it, vi } from "vitest";
import type { CreateClosureBody, CreateClosuresBody, DateRule } from "@mbe/types";
import { STRANDED_ISSUE_DETAIL_MAX } from "@mbe/types";

vi.mock("./database.js", () => ({ prisma: {} }));

const { createClosure, createClosures, reopenClosure, mayClose } =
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
  /** The one service every day runs, in minutes from the service day's midnight. */
  service: {
    opensAt: number;
    lastSeatingAt: number;
    closesAt: number;
    rules?: { version: 1; bufferMinutes: number };
  };
  reservations: Res[];
  holds: Hold[];
  dateRules: Record<string, unknown>[];
  changes: {
    id: string;
    actorId: string;
    inverse: unknown;
    kind: string;
    notifiedGuests: boolean;
    summary: string;
    /** The venue version the change produced. */
    version?: number;
  }[];
  outcomes: Record<string, unknown>[];
  events: { reservationId: string; kind: string; actorId: string }[];
  /** Counts every write that would have moved money; the closure must make none. */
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
    dateRules: [],
    changes: [],
    outcomes: [],
    events: [],
    deposits: { writes: 0 },
    ...patch,
  };
}

/** The query shapes the closure store sends, as far as the fake reads them. */
interface Where {
  /** A plain id in one query, `{ in }` / `{ not }` in others. */
  id: string & { in: string[]; not: string };
  tableId: string;
  status: string;
  startTime: { lt: Date };
  endTime: { gt: Date };
  dateRuleId: string;
  action: string;
  /** The outcome's booking, filtered by when it starts (a notice is only worth sending ahead of it). */
  reservation: { startTime: { gt: Date } };
  inverse: { path: string[]; equals: unknown };
}

interface HoldWhere {
  tableId: string;
  expiresAt: { gt: Date };
  startTime: { lt: Date };
  endTime: { gt: Date };
}

function reservationDelegate(w: World) {
  return {
    findMany: vi.fn(async ({ where }: { where: Where }) =>
      w.reservations.filter((r) => {
        if (where.id?.in) return where.id.in.includes(r.id);
        if (r.status === "CANCELLED") return false;
        if (typeof where.tableId !== "string") return true;
        return (
          r.id !== where.id.not &&
          r.tableId === where.tableId &&
          r.startTime < where.startTime.lt &&
          r.endTime > where.endTime.gt
        );
      })
    ),
    findFirst: vi.fn(async ({ where }: { where: Where }) => {
      const clash = w.reservations.find(
        (r) =>
          r.id !== where.id.not &&
          r.tableId === where.tableId &&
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
  if (where.dateRuleId !== undefined) return o.dateRuleId === where.dateRuleId;
  const or = (where as { OR?: Array<Record<string, unknown>> }).OR;
  if (Array.isArray(or)) {
    return or.some(
      (branch) =>
        (branch.dateRuleId !== undefined && o.dateRuleId === branch.dateRuleId) ||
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
      // The given-back read names an action and the booking's dates; the carry read names neither.
      if (!where.action) return mine;
      const { startTime, date } = where.reservation as unknown as {
        startTime: { gt: Date };
        date: { gte: Date; lte?: Date };
      };
      return mine.flatMap((o) => {
        const booking = w.reservations.find((r) => r.id === o.reservationId);
        const inside =
          o.action === where.action &&
          booking !== undefined &&
          booking.startTime > startTime.gt &&
          booking.date >= date.gte &&
          (date.lte === undefined || booking.date <= date.lte);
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

/** A client whose transactions read and write one in-memory world. */
function fakeClient(w: World) {
  const tx = {
    $executeRaw: vi.fn(async (..._args: unknown[]) => 0),
    $executeRawUnsafe: vi.fn(async () => 0),
    schedule: {
      findMany: vi.fn(async () => [
        {
          id: "sch-1",
          venueId: "v",
          name: "Regular",
          kind: "regular",
          isRegular: true,
          archivedAt: null,
        },
      ]),
    },
    venueService: {
      findMany: vi.fn(async () => [
        { id: "vs-dinner", venueId: "v", name: "Dinner", position: 0, archivedAt: null },
      ]),
    },
    scheduleService: {
      findMany: vi.fn(async () => [
        {
          id: "ss-1",
          venueId: "v",
          scheduleId: "sch-1",
          venueServiceId: "vs-dinner",
          ...w.service,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      ]),
    },
    scheduleAssignment: {
      findMany: vi.fn(async () => [
        {
          id: "as-1",
          venueId: "v",
          scheduleId: "sch-1",
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          startsOn: null,
          endsOn: null,
          precedence: 0,
        },
      ]),
    },
    dateRule: {
      findMany: vi.fn(async () => w.dateRules),
      create: vi.fn(async ({ data }: { data: { id: string } & Record<string, unknown> }) => {
        w.dateRules = [...w.dateRules, { venueId: "v", deletedAt: null, tables: [], ...data }];
      }),
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async () => ({})),
    },
    dateRuleTable: { createMany: vi.fn(async () => ({})), deleteMany: vi.fn(async () => ({})) },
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
        if (data?.availabilityVersion) w.version += 1; // only the reopen bumps here
        return { availabilityVersion: w.version };
      }),
    },
    table: { findMany: vi.fn(async () => [{ id: "t-1" }]) },
    floorPlanSection: { findMany: vi.fn(async () => []) },
    reservation: reservationDelegate(w),
    reservationHold: {
      // Both occupancy reads: the preview's tables and the locked move's target window.
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: HoldWhere | { tableId: { in: string[] }; expiresAt: { gt: Date } };
        }) =>
          w.holds
            .filter(
              (h) =>
                h.expiresAt > where.expiresAt.gt &&
                ("startTime" in where
                  ? h.tableId === where.tableId &&
                    h.startTime < where.startTime.lt &&
                    h.endTime > where.endTime.gt
                  : where.tableId.in.includes(h.tableId))
            )
            .map((h, i) => ({ ...h, id: `hold-${i}`, partySize: 2 }))
      ),
      findFirst: vi.fn(async ({ where }: { where: HoldWhere }) => {
        const hold = w.holds.find(
          (h) =>
            h.tableId === where.tableId &&
            h.expiresAt > where.expiresAt.gt &&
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
    // Stripe is down for the whole suite: a deposit write would be a failure.
    deposit: { updateMany: vi.fn(async () => (w.deposits.writes++, { count: 0 })) },
    availabilityChange: changeDelegate(w),
    closureOutcome: outcomeDelegate(w),
  };
  const client = {
    $transaction: vi.fn(async (work: (t: unknown) => Promise<unknown>) => {
      const snapshot = {
        version: w.version,
        reservations: w.reservations.map((r) => ({ ...r })),
        dateRules: w.dateRules,
        changes: w.changes,
        outcomes: w.outcomes,
        events: w.events,
      };
      try {
        return await work(tx);
      } catch (error) {
        Object.assign(w, snapshot); // a refusal rolls the whole transaction back
        throw error;
      }
    }),
  } as never;
  return { client, tx };
}

const closure = (patch: Partial<DateRule> = {}) =>
  ({
    id: "dr-new",
    kind: "closure",
    targetKind: "venue",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    ...patch,
  }) as DateRule;

const body = (patch: Partial<CreateClosureBody> = {}): CreateClosureBody => ({
  expectedVersion: 4,
  rule: closure(),
  decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" }],
  ...patch,
});

const run = async (
  w: World,
  b: CreateClosureBody,
  opts: { key?: string; caller?: typeof MANAGER; now?: Date } = {}
) => {
  const { client, tx } = fakeClient(w);
  const outcome = await createClosure(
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

const SHORTENED = {
  id: "dr-new",
  kind: "special_hours",
  targetKind: "venue",
  startsOn: "2026-12-24",
  endsOn: "2026-12-24",
  payload: {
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
} as DateRule;

describe("createClosure", () => {
  it("cancels the group in the transaction, with events, leaving the deposit held for the refund job", async () => {
    const w = world();
    const { outcome, tx } = await run(w, body());

    expect(outcome).toMatchObject({
      kind: "saved",
      result: {
        ruleId: "dr-new",
        version: 5,
        outcomes: { cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 },
      },
      postCommit: { venueId: "v", ruleId: "dr-new", carried: [], refunds: true, givenBack: null },
    });
    expect(w.reservations.map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect(w.events).toEqual([
      expect.objectContaining({ reservationId: "res-1", kind: "cancelled", actorId: "user-1" }),
      expect.objectContaining({ reservationId: "res-2", kind: "cancelled", actorId: "user-1" }),
    ]);
    const rows = tx.closureOutcome.createMany.mock.calls[0]![0].data;
    expect(rows).toEqual([
      expect.objectContaining({ reservationId: "res-1", action: "cancel", refund: "pending" }),
      expect.objectContaining({ reservationId: "res-2", action: "cancel", refund: "none" }),
    ]);
    expect(w.deposits.writes).toBe(0);
    expect(w.changes[0]).toMatchObject({ kind: "closure", notifiedGuests: true, version: 5 });
    expect(w.changes[0]).toMatchObject({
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
    expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { keep_notify: 2 } } });
    expect(active(w)).toHaveLength(2);
    expect(w.events).toEqual([]);
  });

  it("owes refunds only for a save that cancelled a booking", async () => {
    const { outcome } = await run(
      world(),
      body({ decisions: [{ groupKey: "2026-12-24:closed", action: "keep_notify" }] })
    );
    expect(outcome).toMatchObject({ kind: "saved", postCommit: { refunds: false } });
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
      body({ rule: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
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
      body({ rule: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
    );

    expect(outcome).toEqual({ kind: "move_unavailable", reservationIds: ["res-1"] });
    expect(w.version).toBe(4);
    expect(w.dateRules).toHaveLength(0);
    expect(w.outcomes).toHaveLength(0);
    expect(w.events).toHaveLength(0);
    expect(w.reservations[0]!.startTime).toEqual(new Date("2026-12-25T03:00:00.000Z"));
  });

  it("never moves a booking into the past: a close-early with no later fit refuses the move", async () => {
    const closeEarly = {
      ...SHORTENED,
      startsOn: "2026-10-25",
      endsOn: "2026-10-25",
      payload: {
        version: 1,
        services: [
          {
            venueServiceId: "vs-dinner",
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1260, // closes at 9:00 PM
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
          },
        ],
      },
    } as DateRule;
    const w = world({
      reservations: [
        // 8:00-10:00 PM PDT on Oct 25
        res("res-1", "2026-10-25", "2026-10-26T03:00:00.000Z", "2026-10-26T05:00:00.000Z"),
      ],
    });
    const { outcome } = await run(
      w,
      body({
        rule: closeEarly,
        decisions: [{ groupKey: "2026-10-25:shortened", action: "move" }],
      }),
      { now: new Date("2026-10-26T02:45:00.000Z") } // 7:45 PM PDT
    );
    expect(outcome).toEqual({ kind: "move_unavailable", reservationIds: ["res-1"] });
    expect(w.reservations[0]!.startTime).toEqual(new Date("2026-10-26T03:00:00.000Z"));
  });

  it("moves a booking out of a closure window so it ends where the window starts", async () => {
    const w = world({
      service: { opensAt: 1020, lastSeatingAt: 1350, closesAt: 1380 },
      reservations: [
        // 10:15-11:45 PM PST on Dec 24
        res("res-1", "2026-12-24", "2026-12-25T06:15:00.000Z", "2026-12-25T07:45:00.000Z"),
      ],
    });
    const windowed = closure({
      targetKind: "venue",
      window: { version: 1, from: 1320, to: 1380 }, // 10:00-11:00 PM
    });
    const { outcome } = await run(
      w,
      body({ rule: windowed, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
    );
    expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { move: 1 } } });
    expect(w.reservations[0]).toMatchObject({
      startTime: new Date("2026-12-25T04:30:00.000Z"), // 8:30 PM, ends 10:00 PM
      endTime: new Date("2026-12-25T06:00:00.000Z"),
    });
  });

  it.each(["booking", "hold"] as const)(
    "refuses a move inside a %s's seating buffer on save",
    async (occupant) => {
      const moved = res("moving", "2026-12-24", "2026-12-25T04:00:00Z", "2026-12-25T05:00:00Z");
      // The target is 19:00 local (03:00Z): 14 minutes after the earlier use of the table.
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
      const rule = closure({ window: { version: 1, from: 1200, to: 1380 } });
      const { outcome } = await run(
        w,
        body({ rule, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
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
      body({ rule: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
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
      body({ rule: SHORTENED, decisions: [{ groupKey: "2026-12-24:shortened", action: "move" }] })
    );
    expect(outcome).toEqual({ kind: "move_unavailable", reservationIds: ["res-1"] });
    expect(w.version).toBe(4);
    expect(w.outcomes).toHaveLength(0);
    expect(w.events).toHaveLength(0);
    expect(w.reservations[0]!.startTime).toEqual(new Date("2026-12-25T03:00:00.000Z"));
  });

  it("refuses a move on a closed day", async () => {
    const { outcome } = await run(
      world(),
      body({ decisions: [{ groupKey: "2026-12-24:closed", action: "move" }] })
    );
    expect(outcome).toEqual({ kind: "invalid_decision", groupKeys: ["2026-12-24:closed"] });
  });

  it("refuses a rule kind the command does not save", async () => {
    const tonight = {
      id: "dr-new",
      kind: "tonight",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      payload: { version: 1, closeAt: 1300 },
    } as unknown as DateRule;
    const { outcome } = await run(world(), body({ rule: tonight, decisions: [] }));
    expect(outcome).toMatchObject({ kind: "invalid", issues: [{ code: "unsupported_kind" }] });
  });

  it("leaves no active reservation under the closure unless its outcome is keep", async () => {
    const w = world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
        res("res-3", "2026-12-25", "2026-12-26T03:00:00.000Z", "2026-12-26T04:30:00.000Z"),
      ],
    });
    const { outcome } = await run(
      w,
      body({
        rule: closure({ endsOn: "2026-12-25" }),
        decisions: [
          { groupKey: "2026-12-24:closed", action: "cancel" },
          { groupKey: "2026-12-25:closed", action: "keep_notify" },
        ],
      })
    );

    expect(outcome).toMatchObject({
      kind: "saved",
      result: { outcomes: { cancel: 1, keep_notify: 1 } },
    });
    expect(w.outcomes).toHaveLength(2);
    const ruleStart = new Date("2026-12-24T00:00:00.000Z").getTime();
    const ruleEnd = new Date("2026-12-26T08:00:00.000Z").getTime();
    const overlapping = w.reservations.filter(
      (r) => r.startTime.getTime() < ruleEnd && r.endTime.getTime() > ruleStart
    );
    expect(overlapping.length).toBeGreaterThanOrEqual(2);
    for (const r of overlapping) {
      const o = w.outcomes.find((x) => x.reservationId === r.id);
      expect(r.status === "CANCELLED" || String(o?.action).startsWith("keep_")).toBe(true);
    }
    expect(w.deposits.writes).toBe(0);
  });

  it("saves nothing when a group has no decision", async () => {
    const w = world();
    const { outcome } = await run(w, body({ decisions: [] }));
    expect(outcome).toEqual({ kind: "decision_required", groupKeys: ["2026-12-24:closed"] });
    expect(w.version).toBe(4);
    expect(w.dateRules).toHaveLength(0);
    expect(w.outcomes).toHaveLength(0);
  });

  it("replays the same key to the stored result and the same post-commit work, changing nothing", async () => {
    const w = world();
    const first = await run(w, body());
    const events = w.events.length;
    const second = await run(w, body());

    // The same work again: a retry re-runs a post-commit step that failed the first time.
    expect(second.outcome).toEqual(first.outcome);
    expect(second.outcome).toMatchObject({ postCommit: { ruleId: "dr-new", refunds: true } });
    expect(w.version).toBe(5);
    expect(w.dateRules).toHaveLength(1);
    expect(w.outcomes).toHaveLength(2);
    expect(w.events).toHaveLength(events);
  });

  it("refuses a key reused for a different closure", async () => {
    const w = world();
    await run(w, body());
    const { outcome } = await run(w, body({ rule: closure({ id: "dr-other" }) }));
    expect(outcome).toEqual({ kind: "key_reused" });
  });

  // Characterization (#7635): a reverted closure's outcome rows stay behind, and closing the same
  // date again must not trip over them. The rows hang off the reverted rule's id; the new closure
  // is a new rule with its own rows.
  it("closes a date again after the first closure was reverted, under a fresh rule id", async () => {
    const w = world();
    const silent = [
      { groupKey: "2026-12-24:closed", action: "keep_silent" as const, acknowledged: true },
    ];
    const first = await run(w, body({ decisions: silent }));
    expect(first.outcome.kind).toBe("saved");

    // A revert soft-deletes the rule and bumps the version; it leaves the outcome rows.
    w.dateRules = [];
    w.version += 1;

    const again = await run(
      w,
      body({ expectedVersion: 6, rule: closure({ id: "dr-again" }), decisions: silent }),
      { key: "key-2" }
    );

    expect(again.outcome.kind).toBe("saved");
    expect(w.dateRules).toHaveLength(1);
    expect(w.outcomes.filter((o) => o.dateRuleId === "dr-new")).toHaveLength(2);
    expect(w.outcomes.filter((o) => o.dateRuleId === "dr-again")).toHaveLength(2);
  });

  it("refuses the same rule id again under a new key as already saved, not a 500", async () => {
    const w = world();
    await run(w, body());
    const { outcome } = await run(w, body({ expectedVersion: 5 }), { key: "key-2" });
    expect(outcome).toEqual({ kind: "closure_exists" });
    expect(w.version).toBe(5);
  });

  it("refuses the same rule id under a new key as already saved when the day had no bookings", async () => {
    const w = world({ reservations: [] });
    const first = await run(w, body({ decisions: [] }));
    expect(first.outcome.kind).toBe("saved");
    const { outcome } = await run(w, body({ expectedVersion: 5, decisions: [] }), {
      key: "key-2",
    });
    expect(outcome).toEqual({ kind: "closure_exists" });
    expect(w.version).toBe(5);
  });

  it("marks a cancelled booking's pending deposit for refund, like a held one", async () => {
    const w = world();
    w.reservations[0]!.deposit = {
      amountCents: 4000,
      currency: "usd",
      status: "pending",
      stripePaymentIntentId: "pi_1",
    } as never;
    const { tx } = await run(w, body());
    expect(tx.closureOutcome.createMany.mock.calls[0]![0].data[0]).toMatchObject({
      reservationId: "res-1",
      refund: "pending",
      refundCents: 4000,
    });
  });

  // #8131: staff-created pending deposit, never sent to Stripe: no money was taken.
  it("owes nothing on a pending deposit that never reached Stripe", async () => {
    const w = world();
    w.reservations[0]!.deposit = { amountCents: 4000, currency: "usd", status: "pending" };
    const { tx } = await run(w, body());
    expect(tx.closureOutcome.createMany.mock.calls[0]![0].data[0]).toMatchObject({
      reservationId: "res-1",
      refund: "none",
      refundCents: null,
    });
  });

  // #8131: the outcome stores the estimate of what is owed for the notice, but the estimate never
  // decides whether the refund job runs: an estimate of 0 is still `pending` for the job to check
  // against Stripe (a failed dashboard refund stays counted in the row).
  it("stores the estimate after a partial dashboard refund, and keeps a 0 estimate pending for the job", async () => {
    const w = world();
    const captured = (post: number) =>
      ({
        amountCents: 4000,
        currency: "usd",
        status: "applied",
        stripePaymentIntentId: "pi_1",
        refundAmountCents: null,
        postCaptureRefundCents: post,
      }) as never;
    w.reservations[0]!.deposit = captured(1500);
    w.reservations[1]!.deposit = captured(4000);
    const { tx } = await run(w, body());
    expect(tx.closureOutcome.createMany.mock.calls[0]![0].data).toEqual([
      expect.objectContaining({ reservationId: "res-1", refund: "pending", refundCents: 2500 }),
      expect.objectContaining({ reservationId: "res-2", refund: "pending", refundCents: 0 }),
    ]);
  });

  it("marks a cancelled booking's already-captured deposit for refund", async () => {
    const w = world();
    w.reservations[0]!.deposit = {
      amountCents: 4000,
      currency: "usd",
      status: "applied",
      stripePaymentIntentId: "pi_1",
    } as never;
    const { tx } = await run(w, body());
    expect(tx.closureOutcome.createMany.mock.calls[0]![0].data[0]).toMatchObject({
      reservationId: "res-1",
      refund: "pending",
    });
  });

  it("answers a stale version with the winning change", async () => {
    const w = world({ version: 7 });
    const { outcome } = await run(w, body({ expectedVersion: 4 }));
    expect(outcome.kind).toBe("version_conflict");
    expect(w.dateRules).toHaveLength(0);
  });

  describe("a series growth edit (alongside)", () => {
    /** Thursdays from Dec 1, as the stored row; the edit adds Fridays from Dec 10. */
    const storedSeries = {
      id: "s1",
      venueId: "v",
      kind: "closure",
      targetKind: "venue",
      venueServiceId: null,
      bookingTypes: [],
      startsOn: new Date("2026-12-01T00:00:00.000Z"),
      endsOn: null,
      repeat: { version: 1, weekdays: [4] },
      window: null,
      payload: null,
      useScheduleId: null,
      seriesId: null,
      guestMessage: null,
      staffNote: null,
      expiresAt: null,
      deletedAt: null,
      tables: [],
    };
    const friday = (id: string) =>
      res(id, "2026-12-25", "2026-12-26T03:00:00.000Z", "2026-12-26T04:30:00.000Z");
    const growth = (): World =>
      world({ dateRules: [storedSeries], reservations: [friday("res-1"), friday("res-2")] });
    const split = (): Partial<CreateClosureBody> => ({
      rule: closure({
        id: "s2",
        startsOn: "2026-12-10",
        endsOn: null,
        repeat: { version: 1, weekdays: [4, 5] },
      }),
      alongside: {
        upsert: [
          {
            id: "s1",
            kind: "closure",
            targetKind: "venue",
            startsOn: "2026-12-01",
            endsOn: "2026-12-09",
            repeat: { version: 1, weekdays: [4] },
          },
        ],
        remove: [],
      },
      decisions: [{ groupKey: "2026-12-25:closed", action: "cancel" }],
    });

    it("cancels the newly closed dates and splits the series in one save", async () => {
      const w = growth();
      const { outcome, tx } = await run(w, body(split()));

      expect(outcome).toMatchObject({
        kind: "saved",
        result: { ruleId: "s2", outcomes: { cancel: 2 } },
      });
      expect(w.reservations.map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);
      expect(tx.dateRule.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ id: "s2" }) })
      );
      expect(tx.dateRule.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "s1" },
          data: expect.objectContaining({ endsOn: new Date("2026-12-09T00:00:00.000Z") }),
        })
      );
    });

    it("records the edited rule's own dates, not the wider range the split touched", async () => {
      const w = growth();
      await run(w, body(split()));
      expect((w.changes[0]!.inverse as { closure: unknown }).closure).toMatchObject({
        outcome: { startsOn: "2026-12-10", endsOn: null },
      });
    });

    it("asks for the decision first and writes neither the series nor a cancel without it", async () => {
      const w = growth();
      const { outcome, tx } = await run(w, body({ ...split(), decisions: [] }));

      expect(outcome).toEqual({ kind: "decision_required", groupKeys: ["2026-12-25:closed"] });
      expect(w.reservations.map((r) => r.status)).toEqual(["CONFIRMED", "CONFIRMED"]);
      expect(tx.dateRule.create).not.toHaveBeenCalled();
      expect(tx.dateRule.update).not.toHaveBeenCalled();
      expect(w.version).toBe(4);
    });

    it("leaves a date the replaced series already closed out of the decisions", async () => {
      const w = world({
        dateRules: [storedSeries],
        reservations: [
          res("thu", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
        ],
      });
      const { outcome } = await run(w, body({ ...split(), decisions: [] }));
      expect(outcome.kind).toBe("saved");
      expect(w.reservations[0]!.status).toBe("CONFIRMED");
    });

    it("is a Manager's change", async () => {
      const { outcome } = await run(growth(), body(split()), { caller: HOST });
      expect(outcome).toEqual({ kind: "forbidden" });
    });

    it("refuses to write anything but closures and skips beside the closure", async () => {
      const bad = split();
      const { outcome } = await run(
        growth(),
        body({
          ...bad,
          alongside: { upsert: [{ ...SHORTENED, id: "sh-1" }], remove: [] },
        })
      );
      expect(outcome).toMatchObject({ kind: "invalid" });
    });

    describe("what alongside may change", () => {
      const storedSkip = {
        ...storedSeries,
        id: "k1",
        kind: "skip",
        startsOn: new Date("2026-12-03T00:00:00.000Z"),
        endsOn: new Date("2026-12-03T00:00:00.000Z"),
        repeat: null,
        seriesId: "s1",
      };
      const thu = () =>
        res("thu", "2026-12-03", "2026-12-04T03:00:00.000Z", "2026-12-04T04:30:00.000Z");
      const layered = (extra: Record<string, unknown>[] = []): World =>
        world({ dateRules: [storedSeries, storedSkip, ...extra], reservations: [thu()] });
      const draft = closure({
        id: "s2",
        startsOn: "2026-12-10",
        endsOn: null,
        repeat: { version: 1, weekdays: [4, 5] },
      });
      const unchanged = (): World["dateRules"] => layered().dateRules;

      it("refuses removing a skip, which would close a booked date with no decision", async () => {
        const w = layered();
        const { outcome } = await run(
          w,
          body({ rule: draft, alongside: { upsert: [], remove: ["k1"] }, decisions: [] })
        );
        expect(outcome).toMatchObject({ kind: "invalid" });
        expect(w.reservations[0]!.status).toBe("CONFIRMED");
        expect(w.version).toBe(4);
        expect(w.dateRules).toEqual(unchanged());
      });

      it("refuses removing a rule that is not the replaced series", async () => {
        const hours = {
          ...storedSeries,
          id: "sh1",
          kind: "special_hours",
          repeat: null,
          payload: (SHORTENED as Extract<DateRule, { kind: "special_hours" }>).payload,
        };
        const { outcome } = await run(
          layered([hours]),
          body({ rule: draft, alongside: { upsert: [], remove: ["sh1"] }, decisions: [] })
        );
        expect(outcome).toMatchObject({ kind: "invalid" });
      });

      it("refuses a new closure written beside the series", async () => {
        const { outcome } = await run(
          layered(),
          body({
            rule: draft,
            alongside: { upsert: [closure({ id: "extra" })], remove: ["s1"] },
            decisions: [],
          })
        );
        expect(outcome).toMatchObject({ kind: "invalid" });
      });

      it("refuses an alongside series row that grows", async () => {
        const w = world({
          dateRules: [{ ...storedSeries, endsOn: new Date("2026-12-31T00:00:00.000Z") }],
          reservations: [],
        });
        const grown = {
          id: "s1",
          kind: "closure",
          targetKind: "venue",
          startsOn: "2026-12-01",
          endsOn: "2027-06-30",
          repeat: { version: 1, weekdays: [4] },
        } as DateRule;
        const { outcome } = await run(
          w,
          body({ rule: draft, alongside: { upsert: [grown], remove: [] }, decisions: [] })
        );
        expect(outcome).toMatchObject({ kind: "invalid" });
      });

      it("refuses a moved skip that was changed on the way", async () => {
        const moved = {
          id: "k1",
          kind: "skip",
          targetKind: "venue",
          startsOn: "2026-12-17",
          endsOn: "2026-12-17",
          seriesId: "s2",
        } as DateRule;
        const { outcome } = await run(
          layered(),
          body({ rule: draft, alongside: { upsert: [moved], remove: ["s1"] }, decisions: [] })
        );
        expect(outcome).toMatchObject({ kind: "invalid" });
      });

      it("accepts replacing the series and moving its skip unchanged", async () => {
        const moved = {
          id: "k1",
          kind: "skip",
          targetKind: "venue",
          startsOn: "2026-12-03",
          endsOn: "2026-12-03",
          seriesId: "s2",
        } as DateRule;
        const { outcome } = await run(
          layered(),
          body({
            rule: { ...draft, startsOn: "2026-12-01" },
            alongside: { upsert: [moved], remove: ["s1"] },
            decisions: [],
          })
        );
        expect(outcome.kind).toBe("saved");
        expect(outcome).toMatchObject({ result: { outcomes: { cancel: 0 } } });
      });
    });
  });

  describe("a remove-path series edit built from a series that has since changed (#8028)", () => {
    /** The series as the Manager's client read it: Thursdays from Dec 1, no end. */
    const readSeries: DateRule = {
      id: "s1",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-01",
      endsOn: null,
      repeat: { version: 1, weekdays: [4] },
    } as DateRule;
    const stored = {
      id: "s1",
      venueId: "v",
      kind: "closure",
      targetKind: "venue",
      venueServiceId: null,
      bookingTypes: [],
      startsOn: new Date("2026-12-01T00:00:00.000Z"),
      endsOn: null,
      repeat: { version: 1, weekdays: [4] },
      window: null,
      payload: null,
      useScheduleId: null,
      seriesId: null,
      guestMessage: null,
      staffNote: null,
      expiresAt: null,
      deletedAt: null,
      tables: [],
    };
    /** The draft a client builds from `readSeries` for "All dates": Fridays added. */
    const draft = closure({
      id: "s2",
      startsOn: "2026-12-01",
      endsOn: null,
      repeat: { version: 1, weekdays: [4, 5] },
    });
    const edit = (replaces?: DateRule): Partial<CreateClosureBody> => ({
      rule: draft,
      alongside: { upsert: [], remove: ["s1"], ...(replaces ? { replaces } : {}) },
      decisions: [],
    });
    const changedBy = (teammate: Record<string, unknown>): World =>
      world({ dateRules: [{ ...stored, ...teammate }], reservations: [] });

    it.each([
      ["guest message", { guestMessage: "Closed for a private event" }],
      ["weekdays", { repeat: { version: 1, weekdays: [3, 4] } }],
      ["end date", { endsOn: new Date("2027-03-31T00:00:00.000Z") }],
    ])("answers a changed %s with the version conflict, saving nothing", async (_n, teammate) => {
      const w = changedBy(teammate);
      const { outcome, tx } = await run(w, body(edit(readSeries)));

      expect(outcome.kind).toBe("version_conflict");
      expect(w.version).toBe(4);
      expect(tx.dateRule.create).not.toHaveBeenCalled();
      expect(tx.dateRule.update).not.toHaveBeenCalled();
    });

    describe("a skip a teammate added after the plan was built", () => {
      const storedSkip = {
        ...stored,
        id: "k1",
        kind: "skip",
        startsOn: new Date("2026-12-03T00:00:00.000Z"),
        endsOn: new Date("2026-12-03T00:00:00.000Z"),
        repeat: null,
        seriesId: "s1",
      };
      const moved = {
        id: "k1",
        kind: "skip",
        targetKind: "venue",
        startsOn: "2026-12-03",
        endsOn: "2026-12-03",
        seriesId: "s2",
      } as DateRule;
      const withSkip = (): World => world({ dateRules: [stored, storedSkip], reservations: [] });
      const planned = (upsert: DateRule[], replaces?: DateRule): Partial<CreateClosureBody> => ({
        ...edit(replaces),
        alongside: { upsert, remove: ["s1"], ...(replaces ? { replaces } : {}) },
      });

      it.each([
        ["names the series", readSeries],
        ["is from an older client", undefined],
      ])("refuses a plan that leaves it behind (%s)", async (_n, replaces) => {
        const w = withSkip();
        const { outcome, tx } = await run(w, body(planned([], replaces)));

        expect(outcome.kind).toBe("version_conflict");
        expect(w.version).toBe(4);
        expect(tx.dateRule.create).not.toHaveBeenCalled();
      });

      it("saves a plan that moves every skip of the series", async () => {
        const { outcome } = await run(withSkip(), body(planned([moved], readSeries)));
        expect(outcome.kind).toBe("saved");
      });
    });

    it("saves when the series is still the one the edit was built from", async () => {
      const { outcome } = await run(changedBy({}), body(edit(readSeries)));
      expect(outcome.kind).toBe("saved");
    });

    it("from an older client that names no series, still refuses a changed guest message", async () => {
      const w = changedBy({ guestMessage: "Closed for a private event" });
      const { outcome } = await run(w, body(edit()));
      expect(outcome.kind).toBe("version_conflict");
      expect(w.version).toBe(4);
    });

    it("from an older client that names no series, still accepts the draft's own changes", async () => {
      const { outcome } = await run(changedBy({}), body(edit()));
      expect(outcome.kind).toBe("saved");
    });
  });

  describe("an edit of a one-date or range closure (#7984)", () => {
    /** Dec 24 to 26 as stored: venue closed, no window. */
    const storedRange = {
      id: "c1",
      venueId: "v",
      kind: "closure",
      targetKind: "venue",
      venueServiceId: null,
      bookingTypes: [],
      startsOn: new Date("2026-12-24T00:00:00.000Z"),
      endsOn: new Date("2026-12-26T00:00:00.000Z"),
      repeat: null,
      window: null,
      payload: null,
      useScheduleId: null,
      seriesId: null,
      guestMessage: null,
      staffNote: null,
      expiresAt: null,
      deletedAt: null,
      tables: [],
    };
    const readRange = closure({ id: "c1", startsOn: "2026-12-24", endsOn: "2026-12-26" });
    /** The edit a client builds: the range grows to Dec 28, under a new id, replacing c1. */
    const grow = (patch: Partial<CreateClosureBody> = {}): CreateClosureBody =>
      body({
        rule: closure({ id: "c2", startsOn: "2026-12-24", endsOn: "2026-12-28" }),
        alongside: { upsert: [], remove: ["c1"], replaces: readRange },
        decisions: [],
        ...patch,
      });
    const onDec = (id: string, date: string) => {
      // 7 PM in Los Angeles, on `date`, is 3 AM UTC the next day.
      const next = new Date(Date.parse(`${date}T03:00:00.000Z`) + 86_400_000).toISOString();
      return res(id, date, next, next.replace("03:00", "04:30"));
    };
    const edited = (reservations: Res[] = []): World =>
      world({ dateRules: [storedRange], reservations });

    it("asks only about the booking on the date the edit adds, then saves the new closure", async () => {
      const w = edited([onDec("kept-date", "2026-12-25"), onDec("new-date", "2026-12-27")]);

      const first = await run(w, grow());
      expect(first.outcome).toEqual({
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

    it("carries what the old closure did to each guest onto the edited one, and records it for Undo", async () => {
      const w = edited([]);
      w.outcomes = [{ id: "o-old", dateRuleId: "c1", reservationId: "gone", action: "cancel" }];
      const { outcome } = await run(w, grow());

      // Carried outcomes were decided, told and refunded by the save that made them.
      expect(outcome).toMatchObject({ kind: "saved", postCommit: null });
      expect((w.changes[0]!.inverse as { closure: { carried: unknown } }).closure.carried).toEqual({
        from: "c1",
        outcomeIds: ["o-old"],
      });
    });

    it("leaves the carried outcomes out of the work its own decisions owe", async () => {
      const w = edited([onDec("new-date", "2026-12-27")]);
      w.outcomes = [{ id: "o-old", dateRuleId: "c1", reservationId: "gone", action: "cancel" }];
      const { outcome } = await run(
        w,
        grow({ decisions: [{ groupKey: "2026-12-27:closed", action: "cancel" }] })
      );

      expect(outcome).toMatchObject({
        kind: "saved",
        postCommit: { ruleId: "c2", carried: ["o-old"], refunds: true, givenBack: null },
      });
    });

    describe("a shortened range whose given-back dates hold cancelled guests (#8413)", () => {
      /** Cancelled by the old closure on Dec 25 and 26; the edit keeps only Dec 24. */
      const withTold = () => {
        const w = edited([
          onDec("kept", "2026-12-24"),
          onDec("told-25", "2026-12-25"),
          onDec("told-26", "2026-12-26"),
        ]);
        w.outcomes = [
          { id: "o-kept", dateRuleId: "c1", reservationId: "kept", action: "cancel" },
          { id: "o-25", dateRuleId: "c1", reservationId: "told-25", action: "cancel" },
          { id: "o-26", dateRuleId: "c1", reservationId: "told-26", action: "keep_silent" },
        ];
        return w;
      };
      const shrink = (patch: Partial<CreateClosureBody> = {}): CreateClosureBody =>
        grow({
          rule: closure({ id: "c2", startsOn: "2026-12-24", endsOn: "2026-12-24" }),
          ...patch,
        });

      it("records the told guests in the change, so Undo is not offered", async () => {
        const w = withTold();
        const { outcome } = await run(w, shrink({ tellGivenBackGuests: true }));

        expect(outcome).toMatchObject({
          kind: "saved",
          result: { givenBackNotified: 1 },
          postCommit: {
            ruleId: "c2",
            givenBack: { ruleId: "c1", outcomeIds: ["o-25"], from: "2026-12-25" },
          },
        });
        const change = w.changes[0]!;
        expect(change.notifiedGuests).toBe(true);
        expect((change.inverse as { closure: { givenBack: unknown } }).closure.givenBack).toEqual({
          ruleId: "c1",
          outcomeIds: ["o-25"],
          from: "2026-12-25",
        });
      });

      it("records nothing and leaves Undo offered when the Manager tells no one", async () => {
        const w = withTold();
        const { outcome } = await run(w, shrink({ tellGivenBackGuests: false }));

        if (outcome.kind !== "saved") throw new Error(outcome.kind);
        expect(outcome.postCommit?.givenBack ?? null).toBeNull();
        expect(outcome.result).not.toHaveProperty("givenBackNotified");
        expect(w.changes[0]!.notifiedGuests).toBe(false);
        expect(w.changes[0]!.inverse).not.toHaveProperty("closure.givenBack");
      });

      it("tells no one when no cancelled guest is on a given-back date", async () => {
        const w = edited([onDec("kept", "2026-12-24")]);
        w.outcomes = [{ id: "o-kept", dateRuleId: "c1", reservationId: "kept", action: "cancel" }];
        const { outcome } = await run(w, shrink({ tellGivenBackGuests: true }));

        expect(outcome).toMatchObject({ kind: "saved" });
        expect(w.changes[0]!.notifiedGuests).toBe(false);
      });

      it("answers a replay with the same count and owes the same reopen notice", async () => {
        const w = withTold();
        const first = await run(w, shrink({ tellGivenBackGuests: true }));
        const again = await run(w, shrink({ tellGivenBackGuests: true }));
        expect(again.outcome).toMatchObject({ kind: "saved", result: { givenBackNotified: 1 } });
        expect(again.outcome).toEqual(first.outcome);
      });
    });

    it("saves a shortened range with no question, since it only gives dates back", async () => {
      const { outcome } = await run(
        edited([onDec("a", "2026-12-25")]),
        grow({ rule: closure({ id: "c2", startsOn: "2026-12-24", endsOn: "2026-12-24" }) })
      );
      expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { cancel: 0 } } });
    });

    it("needs the closure as the client read it", async () => {
      const { outcome } = await run(edited(), grow({ alongside: { upsert: [], remove: ["c1"] } }));
      expect(outcome).toMatchObject({
        kind: "invalid",
        issues: [{ code: "replaces_required" }],
      });
    });

    it("answers a closure a teammate changed since with the version conflict, saving nothing", async () => {
      const w = world({
        dateRules: [{ ...storedRange, endsOn: new Date("2026-12-30T00:00:00.000Z") }],
        reservations: [],
      });
      const { outcome, tx } = await run(w, grow());

      expect(outcome.kind).toBe("version_conflict");
      expect(w.version).toBe(4);
      expect(tx.dateRule.create).not.toHaveBeenCalled();
    });

    it("is a Manager's change", async () => {
      const { outcome } = await run(edited(), grow(), { caller: HOST });
      expect(outcome).toEqual({ kind: "forbidden" });
    });

    it("replaces one closure and writes nothing else beside it", async () => {
      const { outcome } = await run(
        edited(),
        grow({
          alongside: { upsert: [closure({ id: "extra" })], remove: ["c1"], replaces: readRange },
        })
      );
      expect(outcome).toMatchObject({ kind: "invalid" });
    });
  });

  describe("Host emergency limits", () => {
    const tonight = closure({ id: "dr-tonight", startsOn: "2026-10-25", endsOn: "2026-10-25" });
    const none = { reservations: [] };

    it("allows the whole-venue close for tonight when the grant is on", async () => {
      const w = world({ hostEmergencyClose: true, ...none });
      const { outcome } = await run(w, body({ rule: tonight, decisions: [] }), { caller: HOST });
      expect(outcome.kind).toBe("saved");
    });

    it.each([
      ["the grant is off", false, tonight],
      ["it is another date", true, closure({ startsOn: "2026-10-26", endsOn: "2026-10-26" })],
      [
        "it targets one service",
        true,
        { ...tonight, targetKind: "service", venueServiceId: "vs-dinner" },
      ],
      ["it is a time window", true, { ...tonight, window: { version: 1, from: 1200, to: 1260 } }],
    ])("refuses a Host when %s", async (_why, grant, rule) => {
      const w = world({ hostEmergencyClose: grant as boolean, ...none });
      const { outcome } = await run(w, body({ rule: rule as DateRule, decisions: [] }), {
        caller: HOST,
      });
      expect(outcome).toEqual({ kind: "forbidden" });
      expect(w.version).toBe(4);
    });

    it("treats a Friday 22:00-02:00 service as Friday's at Saturday 00:30", async () => {
      const overnight = { opensAt: 1320, lastSeatingAt: 1500, closesAt: 1560 };
      const satHalfPast12 = new Date("2026-10-31T07:30:00.000Z"); // Sat 00:30 PDT
      const friday = closure({ id: "dr-fri", startsOn: "2026-10-30", endsOn: "2026-10-30" });
      const saturday = closure({ id: "dr-sat", startsOn: "2026-10-31", endsOn: "2026-10-31" });

      const ok = world({ hostEmergencyClose: true, service: overnight, ...none });
      const fri = await run(ok, body({ rule: friday, decisions: [] }), {
        caller: HOST,
        now: satHalfPast12,
      });
      expect(fri.outcome.kind).toBe("saved");

      const no = world({ hostEmergencyClose: true, service: overnight, ...none });
      const sat = await run(no, body({ rule: saturday, decisions: [] }), {
        caller: HOST,
        now: satHalfPast12,
      });
      expect(sat.outcome).toEqual({ kind: "forbidden" });
    });

    it("lets the Host who saved the close replay it after the day has passed, and no other Host", async () => {
      const w = world({ hostEmergencyClose: true, ...none });
      const first = await run(w, body({ rule: tonight, decisions: [] }), { caller: HOST });
      const nextWeek = new Date("2026-11-02T19:00:00.000Z");

      const same = await run(w, body({ rule: tonight, decisions: [] }), {
        caller: HOST,
        now: nextWeek,
      });
      expect(same.outcome).toEqual(first.outcome);

      const other = await run(w, body({ rule: tonight, decisions: [] }), {
        caller: { isManager: false, actorId: "host-2" },
        now: nextWeek,
      });
      expect(other.outcome).toEqual({ kind: "forbidden" });
    });
  });
});

describe("createClosures (several dates in one save)", () => {
  const christmas = closure({ id: "dr-25", startsOn: "2026-12-25", endsOn: "2026-12-25" });
  const twoDays = () =>
    world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
        res("res-3", "2026-12-25", "2026-12-26T03:00:00.000Z", "2026-12-26T04:30:00.000Z", false),
      ],
    });
  const items = [
    { rule: closure(), decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" as const }] },
    {
      rule: christmas,
      decisions: [{ groupKey: "2026-12-25:closed", action: "keep_notify" as const }],
    },
  ];
  const runBatch = (
    w: World,
    batch: CreateClosuresBody["items"],
    opts: { key?: string; caller?: typeof MANAGER } = {}
  ) => {
    const { client } = fakeClient(w);
    return createClosures(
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
          { ruleId: "dr-new", version: 5, outcomes: { cancel: 1 } },
          { ruleId: "dr-25", version: 6, outcomes: { keep_notify: 1 } },
        ],
      },
      postCommit: [
        { ruleId: "dr-new", refunds: true },
        { ruleId: "dr-25", refunds: false },
      ],
    });
    expect(w.dateRules).toHaveLength(2);
    expect(w.changes).toHaveLength(2);
    expect(w.reservations.map((r) => r.status)).toEqual(["CANCELLED", "CONFIRMED"]);
  });

  it("saves none when a later item lacks a decision, cancelling nothing", async () => {
    const w = twoDays();
    const outcome = await runBatch(w, [items[0]!, { rule: christmas, decisions: [] }]);

    expect(outcome).toEqual({ kind: "decision_required", groupKeys: ["2026-12-25:closed"] });
    expect(w.version).toBe(4);
    expect(w.dateRules).toHaveLength(0);
    expect(w.outcomes).toHaveLength(0);
    expect(w.reservations.map((r) => r.status)).toEqual(["CONFIRMED", "CONFIRMED"]);
  });

  it("replays the same key to the stored results, changing nothing", async () => {
    const w = twoDays();
    const first = await runBatch(w, items);
    const second = await runBatch(w, items);

    expect(second).toEqual(first);
    expect(w.version).toBe(6);
    expect(w.dateRules).toHaveLength(2);
  });

  it("refuses a Host, and the same rule id twice", async () => {
    const w = twoDays();
    expect(await runBatch(w, items, { caller: HOST })).toEqual({ kind: "forbidden" });
    expect(await runBatch(w, [items[0]!, items[0]!])).toEqual({ kind: "closure_exists" });
    expect(w.version).toBe(4);
  });

  it("refuses a key reused for a different batch, replaying neither a subset nor appended items", async () => {
    const w = twoDays();
    await runBatch(w, items);
    const extra = {
      rule: closure({ id: "dr-26", startsOn: "2026-12-26", endsOn: "2026-12-26" }),
      decisions: [],
    };

    expect(await runBatch(w, [items[0]!])).toEqual({ kind: "key_reused" });
    expect(await runBatch(w, [...items, extra])).toEqual({ kind: "key_reused" });
    expect(w.dateRules).toHaveLength(2);
    expect(w.version).toBe(6);
  });

  it("decides special hours beside a closure: the shortened group moves, the closed one cancels", async () => {
    const w = world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
        res("res-3", "2026-12-25", "2026-12-26T03:00:00.000Z", "2026-12-26T04:30:00.000Z", false),
      ],
    });
    const outcome = await runBatch(w, [
      {
        rule: SHORTENED,
        decisions: [{ groupKey: "2026-12-24:shortened", action: "move" as const }],
      },
      {
        rule: christmas,
        decisions: [{ groupKey: "2026-12-25:closed", action: "cancel" as const }],
      },
    ]);

    expect(outcome).toMatchObject({
      kind: "saved",
      result: {
        results: [{ outcomes: { move: 1 } }, { outcomes: { cancel: 1 } }],
      },
    });
    expect(w.reservations.map((r) => r.status)).toEqual(["CONFIRMED", "CANCELLED"]);
  });

  it("gives a booking under two overlapping items exactly one outcome and one refund", async () => {
    const w = world({
      reservations: [
        res("res-1", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
      ],
    });
    const range = closure({ id: "dr-range", startsOn: "2026-12-24", endsOn: "2026-12-25" });
    const outcome = await runBatch(w, [items[0]!, { rule: range, decisions: [] }]);

    expect(outcome.kind).toBe("saved");
    const rows = w.outcomes.filter((o) => o.reservationId === "res-1");
    expect(rows).toEqual([expect.objectContaining({ action: "cancel", refund: "pending" })]);
  });
});

describe("mayClose", () => {
  it("lets a Manager preview anything and a Host only the emergency close", async () => {
    const w = world({ hostEmergencyClose: true });
    const { client } = fakeClient(w);
    const tonight = closure({ startsOn: "2026-10-25", endsOn: "2026-10-25" });
    expect(await mayClose("v", true, closure(), NOW, client)).toBe(true);
    expect(await mayClose("v", false, tonight, NOW, client)).toBe(true);
    expect(await mayClose("v", false, closure(), NOW, client)).toBe(false);
  });
});

describe("reopenClosure", () => {
  const rowFor = (kind: string) => ({
    id: "dr-new",
    venueId: "v",
    kind,
    targetKind: "venue",
    bookingTypes: [],
    tables: [],
    startsOn: new Date("2026-12-24T00:00:00.000Z"),
    endsOn: new Date("2026-12-24T00:00:00.000Z"),
    payload: {},
    source: "manual",
    deletedAt: null,
    venueServiceId: null,
    useScheduleId: null,
    expiresAt: null,
    repeat: null,
    window: null,
    seriesId: null,
    guestMessage: null,
    staffNote: null,
  });
  const reopen = (w: World, caller = MANAGER, ruleId = "dr-new") => {
    const { client, tx } = fakeClient(w);
    return reopenClosure(
      { venueId: "v", ruleId, caller, tellCancelledGuests: true, now: NOW },
      client
    ).then((outcome) => ({ outcome, tx }));
  };

  it("soft-deletes the rule and bumps the version, leaving cancelled guests cancelled", async () => {
    const w = world();
    await run(w, body());
    w.dateRules = [rowFor("closure")];

    const { outcome, tx } = await reopen(w);

    expect(outcome).toMatchObject({ kind: "reopened", result: { changeId: expect.any(String) } });
    expect(tx.dateRule.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { deletedAt: NOW } })
    );
    expect(active(w)).toHaveLength(0);
    expect(w.changes.at(-1)).toMatchObject({
      kind: "reopen",
      notifiedGuests: true,
      version: w.version,
      summary: "Closure reopened (2026-12-24)",
      summaryDetail: {
        code: "closure_reopened",
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
      },
    });
  });

  describe("a reopen from a view of the rule that has since changed (#8121)", () => {
    // The rule as a client read it: the shape of the config response.
    const seenRule = (patch: Record<string, unknown> = {}) => ({
      id: "dr-new",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      ...patch,
    });
    const seenChild = (id: string, day: string) => ({
      id,
      kind: "skip",
      targetKind: "venue",
      seriesId: "dr-new",
      startsOn: day,
      endsOn: day,
    });
    const reopenSeen = (w: World, seen: unknown) => {
      const { client } = fakeClient(w);
      const before = { version: w.version, changes: w.changes.length };
      return reopenClosure(
        {
          venueId: "v",
          ruleId: "dr-new",
          caller: MANAGER,
          tellCancelledGuests: false,
          now: NOW,
          seen: seen as never,
        },
        client
      ).then((outcome) => ({ outcome, before }));
    };
    const storedRule = (patch: Record<string, unknown> = {}) => ({
      ...rowFor("closure"),
      ...patch,
    });

    it("reopens a rule the caller saw as it is, whatever else was saved since", async () => {
      const w = world({ version: 9 });
      w.dateRules = [storedRule(), { ...rowFor("closure"), id: "unrelated" }];

      const { outcome } = await reopenSeen(w, { rule: seenRule(), children: [] });

      expect(outcome.kind).toBe("reopened");
    });

    it("refuses as a version conflict when a teammate extended the rule, changing nothing", async () => {
      const w = world({ version: 6 });
      w.dateRules = [storedRule({ endsOn: new Date("2026-12-31T00:00:00.000Z") })];

      const { outcome, before } = await reopenSeen(w, { rule: seenRule(), children: [] });

      expect(outcome).toMatchObject({ kind: "version_conflict" });
      expect(w.version).toBe(before.version);
      expect(w.changes).toHaveLength(before.changes);
      expect(w.dateRules).toHaveLength(1);
    });

    it("refuses when a skip was added to the rule since the caller read it", async () => {
      const w = world();
      w.dateRules = [storedRule(), { ...rowFor("skip"), id: "k9", seriesId: "dr-new" }];

      const { outcome } = await reopenSeen(w, { rule: seenRule(), children: [] });

      expect(outcome).toMatchObject({ kind: "version_conflict" });
    });

    it("refuses when a skip the caller saw is gone", async () => {
      const w = world();
      w.dateRules = [storedRule()];

      const { outcome } = await reopenSeen(w, {
        rule: seenRule(),
        children: [seenChild("k1", "2026-12-24")],
      });

      expect(outcome).toMatchObject({ kind: "version_conflict" });
    });

    it("reads an empty message and a missing one as the same, as the route's Ajv turns null into an empty string", async () => {
      const w = world();
      w.dateRules = [storedRule()];

      const { outcome } = await reopenSeen(w, {
        rule: seenRule({ guestMessage: "", staffNote: "", venueServiceId: "", seriesId: "" }),
        children: [],
      });

      expect(outcome.kind).toBe("reopened");
    });

    it("reports the version the venue is on, not the bump it took to read the rule", async () => {
      const w = world({ version: 6 });
      w.dateRules = [storedRule({ endsOn: new Date("2026-12-31T00:00:00.000Z") })];

      const { outcome } = await reopenSeen(w, { rule: seenRule(), children: [] });

      expect(outcome).toMatchObject({ kind: "version_conflict", currentVersion: 6 });
    });

    it("keeps today's behaviour when the caller sends nothing it saw", async () => {
      const w = world();
      w.dateRules = [storedRule({ endsOn: new Date("2026-12-31T00:00:00.000Z") })];

      const { outcome } = await reopenSeen(w, undefined);

      expect(outcome.kind).toBe("reopened");
    });
  });

  describe("a series (#7685)", () => {
    const series = {
      ...rowFor("closure"),
      id: "s1",
      endsOn: null,
      repeat: { version: 1, weekdays: [4] },
    };
    const child = (id: string, kind: string, day: string) => ({
      ...rowFor(kind),
      id,
      seriesId: "s1",
      startsOn: new Date(`${day}T00:00:00.000Z`),
      endsOn: new Date(`${day}T00:00:00.000Z`),
    });
    const layered = () => {
      const w = world();
      w.dateRules = [
        series,
        child("k1", "skip", "2026-12-03"),
        child("e1", "closure", "2026-12-10"),
        { ...rowFor("closure"), id: "other" },
      ];
      return w;
    };

    it("deletes the series' skips and one-date edits with it, leaving other rules", async () => {
      const w = layered();
      const { client, tx } = fakeClient(w);

      const outcome = await reopenClosure(
        { venueId: "v", ruleId: "s1", caller: MANAGER, tellCancelledGuests: false, now: NOW },
        client
      );

      expect(outcome.kind).toBe("reopened");
      const deleted = JSON.stringify(tx.dateRule.updateMany.mock.calls);
      for (const id of ["s1", "k1", "e1"]) expect(deleted).toContain(id);
      expect(deleted).not.toContain("other");
    });

    it("records an inverse that restores the series and every child exactly", async () => {
      const w = layered();
      await reopen(w, MANAGER, "s1");

      const inverse = JSON.stringify(w.changes.at(-1));
      for (const id of ["s1", "k1", "e1"]) expect(inverse).toContain(id);
      expect(inverse).not.toContain("other");
    });

    it("leaves a single-date reopen unchanged", async () => {
      const w = layered();
      const { tx } = await reopen(w, MANAGER, "other");

      const deleted = JSON.stringify(tx.dateRule.updateMany.mock.calls);
      expect(deleted).toContain("other");
      for (const id of ["s1", "k1", "e1"]) expect(deleted).not.toContain(id);
    });

    // Thursday Dec 24: the series closes the whole day; the edit opens it until 10 PM.
    const editedThursday = () => {
      const w = world();
      w.dateRules = [
        series,
        {
          ...child("e1", "closure", "2026-12-24"),
          window: { version: 1, from: 1320, to: 1440 },
        },
      ];
      return w;
    };

    it("refuses to remove a one-date edit when the series would close a booking out (#7975)", async () => {
      const w = editedThursday(); // res-1 is booked at 7 PM that day
      const before = { rules: w.dateRules, version: w.version, changes: w.changes.length };

      const { outcome } = await reopen(w, MANAGER, "e1");

      expect(outcome).toMatchObject({
        kind: "invalid",
        issues: expect.arrayContaining([
          expect.objectContaining({ path: "reservations.res-1", code: "strands_booking" }),
        ]),
      });
      expect({ rules: w.dateRules, version: w.version, changes: w.changes.length }).toEqual(before);
    });

    it("names each stranded booking on its issue, so the client can list and link it (#8043)", async () => {
      const w = editedThursday();

      const { outcome } = await reopen(w, MANAGER, "e1");

      expect(outcome).toMatchObject({
        kind: "invalid",
        issues: expect.arrayContaining([
          expect.objectContaining({
            path: "reservations.res-1",
            code: "strands_booking",
            reservation: {
              id: "res-1",
              guestName: "res-1",
              serviceDate: "2026-12-24",
              startTime: "2026-12-25T03:00:00.000Z",
              partySize: 2,
              reason: expect.any(String),
            },
          }),
        ]),
      });
      // The message is what the agent relays to a model: it never carries a name.
      for (const issue of (outcome as { issues: { message: string }[] }).issues) {
        expect(issue.message).not.toMatch(/res-\d/);
      }
    });

    it("keeps one issue per booking but names only the first few, so the count stays true (#8043)", async () => {
      const w = editedThursday();
      const total = STRANDED_ISSUE_DETAIL_MAX + 7;
      w.reservations = Array.from({ length: total }, (_, i) =>
        res(`res-${i}`, "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z")
      );

      const { outcome } = await reopen(w, MANAGER, "e1");

      const issues = (outcome as { issues: { reservation?: unknown }[] }).issues;
      expect(issues).toHaveLength(total);
      expect(issues.filter((i) => i.reservation !== undefined)).toHaveLength(
        STRANDED_ISSUE_DETAIL_MAX
      );
      expect(issues.slice(0, STRANDED_ISSUE_DETAIL_MAX).every((i) => i.reservation)).toBe(true);
    });

    it("names the soonest bookings first, whatever order the database returns them (#8043)", async () => {
      const w = editedThursday();
      const total = STRANDED_ISSUE_DETAIL_MAX + 7;
      // Later bookings first, and two at the same minute: the order is start time, then id.
      w.reservations = Array.from({ length: total }, (_, i) => {
        const minute = total - i; // res-0 is the latest, the last is the soonest
        const start = new Date(Date.parse("2026-12-25T03:00:00.000Z") + minute * 60_000);
        return res(`res-${i}`, "2026-12-24", start.toISOString(), start.toISOString());
      });
      w.reservations.push(
        res("res-b", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z"),
        res("res-a", "2026-12-24", "2026-12-25T03:00:00.000Z", "2026-12-25T04:30:00.000Z")
      );

      const { outcome } = await reopen(w, MANAGER, "e1");

      const issues = (outcome as { issues: { reservation?: { id: string } }[] }).issues;
      const named = issues.flatMap((i) => (i.reservation ? [i.reservation.id] : []));
      expect(named).toHaveLength(STRANDED_ISSUE_DETAIL_MAX);
      expect(named.slice(0, 2)).toEqual(["res-a", "res-b"]);
      expect(named).toContain(`res-${total - 1}`);
      expect(named).not.toContain("res-0");
    });

    it("takes the venue row before it scans bookings, so an in-flight booking is seen (#7975)", async () => {
      const w = editedThursday();
      w.reservations = [];
      const { tx } = await reopen(w, MANAGER, "e1");

      const firstWrite = Math.min(
        ...tx.venue.update.mock.invocationCallOrder,
        ...tx.venue.updateMany.mock.invocationCallOrder
      );
      expect(tx.reservation.findMany).toHaveBeenCalled();
      expect(firstWrite).toBeLessThan(tx.reservation.findMany.mock.invocationCallOrder[0]!);
    });

    it("ignores a cancelled booking when deciding whether the date is stranded", async () => {
      const w = editedThursday();
      w.reservations = w.reservations.map((r) => ({ ...r, status: "CANCELLED" }));

      const { outcome } = await reopen(w, MANAGER, "e1");

      expect(outcome.kind).toBe("reopened");
    });

    it("refuses when only an overnight booking depends on the edit", async () => {
      const w = editedThursday();
      // A 22:00-02:00 service: Friday 00:30 local is still Thursday's service day. The edit only
      // closes from 01:00, so it is what keeps the 00:30 booking open against the series.
      w.service = { opensAt: 1320, lastSeatingAt: 1500, closesAt: 1560 };
      w.dateRules = w.dateRules.map((r) =>
        r.id === "e1" ? { ...r, window: { version: 1, from: 1500, to: 1560 } } : r
      );
      w.reservations = [
        res("res-night", "2026-12-24", "2026-12-25T08:30:00.000Z", "2026-12-25T10:00:00.000Z"),
      ];

      const { outcome } = await reopen(w, MANAGER, "e1");

      expect(outcome).toMatchObject({
        kind: "invalid",
        issues: [expect.objectContaining({ path: "reservations.res-night" })],
      });
    });

    it("still removes a one-date edit when no booking depends on it", async () => {
      const w = editedThursday();
      w.reservations = [];

      const { outcome } = await reopen(w, MANAGER, "e1");

      expect(outcome.kind).toBe("reopened");
    });
  });

  describe("a date another closure also closes (#8006)", () => {
    const other = (fields: Record<string, unknown> = {}) => ({
      ...rowFor("closure"),
      id: "other",
      ...fields,
    });

    it("says the date stays closed, naming the closure, and asks no notice to rebook it", async () => {
      const w = world();
      await run(w, body());
      w.dateRules = [rowFor("closure"), other()];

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
      expect(w.changes.at(-1)).toMatchObject({ kind: "reopen", notifiedGuests: false });
    });

    it("says which date of a range stays closed, and still lets the notice go", async () => {
      const w = world();
      await run(w, body());
      const range = {
        ...rowFor("closure"),
        startsOn: new Date("2026-12-23T00:00:00.000Z"),
        endsOn: new Date("2026-12-25T00:00:00.000Z"),
      };
      w.dateRules = [range, other()];

      const { outcome } = await reopen(w);

      expect(outcome).toMatchObject({
        kind: "reopened",
        result: {
          notified: 2,
          stillClosed: { everyDate: false, by: [{ ruleId: "other", dates: ["2026-12-24"] }] },
        },
        notice: { venueId: "v", ruleId: "dr-new" },
      });
    });

    it("reports nothing staying closed when no other closure is there", async () => {
      const w = world();
      await run(w, body());
      w.dateRules = [rowFor("closure")];

      const { outcome } = await reopen(w);

      expect(outcome).toMatchObject({
        kind: "reopened",
        result: { stillClosed: { everyDate: false, by: [] } },
      });
    });
  });

  describe("who a reopen notice can reach (#7975)", () => {
    const closedWithTwoGuests = async () => {
      const w = world();
      await run(w, body());
      w.dateRules = [rowFor("closure")];
      return w;
    };

    it("counts only the cancelled guests whose booking is still ahead, and says so on the audit row", async () => {
      const w = await closedWithTwoGuests();
      // res-2's booking has started by the time the closure is reopened.
      w.reservations = w.reservations.map((r) =>
        r.id === "res-2" ? { ...r, startTime: new Date("2026-10-20T01:00:00.000Z") } : r
      );

      const { outcome } = await reopen(w);

      expect(outcome).toMatchObject({ kind: "reopened", result: { notified: 1 } });
      expect(w.changes.at(-1)).toMatchObject({
        kind: "reopen",
        notifiedGuests: true,
        version: w.version,
      });
    });

    it("records no guests told when every cancelled booking is already over", async () => {
      const w = await closedWithTwoGuests();
      w.reservations = w.reservations.map((r) => ({
        ...r,
        startTime: new Date("2026-10-20T01:00:00.000Z"),
      }));

      const { outcome } = await reopen(w);

      expect(outcome).toMatchObject({ kind: "reopened", result: { notified: 0 } });
      expect(w.changes.at(-1)).toMatchObject({ notifiedGuests: false });
    });

    it("tells nobody when the Manager did not ask to", async () => {
      const w = await closedWithTwoGuests();
      const { client } = fakeClient(w);

      const outcome = await reopenClosure(
        { venueId: "v", ruleId: "dr-new", caller: MANAGER, tellCancelledGuests: false, now: NOW },
        client
      );

      expect(outcome).toMatchObject({ kind: "reopened", result: { notified: 0 }, notice: null });
      expect(w.changes.at(-1)).toMatchObject({ notifiedGuests: false });
    });
  });

  it("answers a replay of the original key after the reopen with the stored result, changing nothing", async () => {
    const w = world();
    const first = await run(w, body());
    w.dateRules = [rowFor("closure")];
    await reopen(w);
    const [events, changes, version] = [w.events.length, w.changes.length, w.version];

    const replay = await run(w, body());

    expect(replay.outcome).toEqual(first.outcome);
    expect([w.events.length, w.changes.length, w.version]).toEqual([events, changes, version]);
  });

  it("is not found for an unknown rule or a kind the command does not save", async () => {
    const w = world();
    w.dateRules = [{ ...rowFor("tonight"), payload: { version: 1, closeAt: 1300 } }];
    expect((await reopen(w)).outcome).toEqual({ kind: "not_found" });
    expect((await reopen(world(), MANAGER, "nope")).outcome).toEqual({ kind: "not_found" });
  });

  it("lets a Host reopen only the emergency close they made", async () => {
    const w = world({ hostEmergencyClose: true, reservations: [] });
    const tonight = closure({ startsOn: "2026-10-25", endsOn: "2026-10-25" });
    await run(w, body({ rule: tonight, decisions: [] }), { caller: HOST });
    w.dateRules = [
      {
        ...rowFor("closure"),
        startsOn: new Date("2026-10-25T00:00:00.000Z"),
        endsOn: new Date("2026-10-25T00:00:00.000Z"),
      },
    ];

    const other = await reopen(w, { isManager: false, actorId: "host-2" });
    expect(other.outcome).toEqual({ kind: "forbidden" });

    const author = await reopen(w, HOST);
    expect(author.outcome.kind).toBe("reopened");
  });
});

describe("createClosure for a Tonight close-early (#7529)", () => {
  const TONIGHT_KINDS = new Set(["tonight"]);
  const closeEarly = {
    id: "t-new",
    kind: "tonight",
    targetKind: "venue",
    startsOn: "2026-10-25",
    endsOn: "2026-10-25",
    payload: { version: 1, closeAt: 1260 },
    expiresAt: "2026-10-26T07:00:00.000Z",
  } as DateRule;
  const tonightWorld = () =>
    world({
      reservations: [
        res("res-t", "2026-10-25", "2026-10-26T04:30:00.000Z", "2026-10-26T06:00:00.000Z"),
      ],
    });
  const tonightBody = (patch: Partial<CreateClosureBody> = {}) =>
    body({
      rule: closeEarly,
      decisions: [{ groupKey: "2026-10-25:shortened", action: "cancel" }],
      ...patch,
    });
  const runTonight = async (w: World, b: CreateClosureBody, caller = MANAGER) => {
    const { client } = fakeClient(w);
    return createClosure(
      {
        venueId: "v",
        caller,
        body: b,
        idempotencyKey: "tonight:t-new",
        now: NOW,
        ruleKinds: TONIGHT_KINDS,
      },
      client
    );
  };

  it("lets a Host close early tonight, without the emergency grant, and cancels the late booking", async () => {
    const w = tonightWorld();
    const outcome = await runTonight(w, tonightBody(), HOST);

    expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { cancel: 1 } } });
    expect(w.reservations[0]!.status).toBe("CANCELLED");
    expect(w.events).toEqual([
      expect.objectContaining({ reservationId: "res-t", kind: "cancelled" }),
    ]);
    expect(w.changes[0]!.summary).toMatch(/^Closing early 2026-10-25/);
    expect(w.changes[0]).toMatchObject({
      summaryDetail: { code: "close_early_saved", startsOn: "2026-10-25", cancelled: 1 },
    });
    expect((w.changes[0]!.inverse as { closure: unknown }).closure).toMatchObject({
      outcome: {
        cancelled: 1,
        moved: 0,
        kept: 0,
        closeEarly: true,
        startsOn: "2026-10-25",
        endsOn: "2026-10-25",
      },
    });
  });

  it("asks for a decision for the bookings after the new close", async () => {
    const w = tonightWorld();
    const outcome = await runTonight(w, tonightBody({ decisions: [] }), HOST);
    expect(outcome).toEqual({ kind: "decision_required", groupKeys: ["2026-10-25:shortened"] });
    expect(w.reservations[0]!.status).toBe("CONFIRMED");
  });

  it("refuses a Host a close-early dated another day", async () => {
    const other = { ...closeEarly, startsOn: "2026-10-27", endsOn: "2026-10-27" } as DateRule;
    const outcome = await runTonight(tonightWorld(), tonightBody({ rule: other }), HOST);
    expect(outcome).toEqual({ kind: "forbidden" });
  });

  describe("a close-early that removes the whole of tonight is the emergency close", () => {
    const at = (closeAt: number, patch: Partial<DateRule> = {}) =>
      ({ ...closeEarly, ...patch, payload: { version: 1, closeAt } }) as DateRule;
    const closed = [{ groupKey: "2026-10-25:shortened", action: "cancel" as const }];

    it.each([
      ["closeAt 0 for the venue", at(0)],
      ["a close before dinner opens", at(1000)],
      ["a close exactly at dinner's open", at(1020)],
      [
        "dinner's own close-early before it opens",
        at(1000, { targetKind: "service", venueServiceId: "vs-dinner" }),
      ],
    ])("refuses a Host without the grant: %s", async (_label, rule) => {
      const w = tonightWorld();
      const outcome = await runTonight(w, tonightBody({ rule, decisions: closed }), HOST);
      expect(outcome).toEqual({ kind: "forbidden" });
      expect(w.reservations[0]!.status).toBe("CONFIRMED");
      expect(w.changes).toEqual([]);
    });

    describe("what is left bookable from now decides, whatever the payload kind (#7687)", () => {
      // 17:20 in Los Angeles, twenty minutes into dinner (opens 17:00 = 1020).
      const LATE = new Date("2026-10-26T00:20:00.000Z");
      const stop = (from: number, to: number, patch: Partial<DateRule> = {}) =>
        ({
          ...closeEarly,
          id: "t-stop",
          ...patch,
          payload: { version: 1, stop: { from, to } },
        }) as DateRule;
      const runAt = async (rule: DateRule, now: Date, w = tonightWorld()) => {
        const { client } = fakeClient(w);
        return createClosure(
          {
            venueId: "v",
            caller: HOST,
            body: tonightBody({ rule, decisions: rule.id === "t-stop" ? [] : closed }),
            idempotencyKey: "tonight:t-new",
            now,
            ruleKinds: TONIGHT_KINDS,
          },
          client
        );
      };

      it.each([
        ["a close-early 15 minutes after open, past by now", at(1035)],
        ["a stop window covering the whole service", stop(1020, 1380)],
        ["a stop window covering what is left of the service", stop(1000, 1380)],
        [
          "a stop window over the whole of dinner",
          stop(1020, 1380, { targetKind: "service", venueServiceId: "vs-dinner" }),
        ],
      ])("refuses a Host without the grant: %s", async (_label, rule) => {
        expect(await runAt(rule, LATE)).toEqual({ kind: "forbidden" });
      });

      it("allows a partial close-early that leaves bookable minutes", async () => {
        expect((await runAt(at(1200), LATE)).kind).toBe("saved");
      });

      it("allows a stop window that leaves bookable minutes", async () => {
        expect((await runAt(stop(1100, 1200), LATE)).kind).toBe("saved");
      });

      it("allows the same change for a Host with the grant", async () => {
        const w = { ...tonightWorld(), hostEmergencyClose: true };
        // Past the permission guard: it now asks for the bookings' decisions instead.
        expect((await runAt(stop(1020, 1380), LATE, w)).kind).not.toBe("forbidden");
      });
    });

    it("lets a Host with the grant close all of tonight early", async () => {
      const w = { ...tonightWorld(), hostEmergencyClose: true };
      const outcome = await runTonight(w, tonightBody({ rule: at(0), decisions: closed }), HOST);
      expect(outcome).toMatchObject({ kind: "saved", result: { outcomes: { cancel: 1 } } });
    });

    it("guards the impact preview the same way", async () => {
      const { client } = fakeClient(tonightWorld());
      expect(await mayClose("v", false, at(0), NOW, client)).toBe(false);
      expect(await mayClose("v", false, at(1260), NOW, client)).toBe(true);
      const granted = fakeClient({ ...tonightWorld(), hostEmergencyClose: true }).client;
      expect(await mayClose("v", false, at(0), NOW, granted)).toBe(true);
    });
  });

  it("is not a closure: POST /closures (default kinds) refuses a Tonight rule", async () => {
    const { outcome } = await run(tonightWorld(), tonightBody());
    expect(outcome).toMatchObject({ kind: "invalid", issues: [{ code: "unsupported_kind" }] });
  });
});
