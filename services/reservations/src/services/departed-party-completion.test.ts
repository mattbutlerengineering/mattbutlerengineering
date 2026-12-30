import { describe, it, expect, vi, beforeEach } from "vitest";
import { JOB_TYPES } from "../jobs/index.js";
import { createDepartedPartyCompletion } from "./departed-party-completion.js";
import { partyCame } from "./party-came.js";

interface FakeBooking {
  id: string;
  venueId: string;
  tableId: string;
  status: string;
  startTime: Date;
  memberIds?: string[];
}

interface FakeEvent {
  tableId: string;
  venueId: string;
  toStatus: string;
  reservationId: string | null;
  createdAt: Date;
}

const NOW = new Date("2026-03-01T20:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000);

const byCreatedAt = (orderBy?: { createdAt: "asc" | "desc" }) => (a: FakeEvent, b: FakeEvent) =>
  orderBy
    ? (a.createdAt.getTime() - b.createdAt.getTime()) * (orderBy.createdAt === "asc" ? 1 : -1)
    : 0;

const db = vi.hoisted(() => ({
  statuses: {} as Record<string, string>,
  events: [] as unknown[],
  bookings: [] as unknown[],
}));

vi.mock("./database.js", () => ({ prisma: {} }));
vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: (_prisma: unknown, _venueId: unknown, fn: (tx: unknown) => unknown) =>
    fn({
      table: {
        findUnique: async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          venueId: "venue-1",
        }),
        findMany: async ({ where }: { where: { id: { in: string[] }; status: string } }) =>
          where.id.in.filter((id) => db.statuses[id] === where.status).map((id) => ({ id })),
      },
      tableEvent: {
        findMany: async ({
          where,
          orderBy,
        }: {
          where: {
            tableId?: { in: string[] };
            reservationId?: string;
            toStatus: string;
            createdAt?: { gt: Date };
          };
          orderBy?: { createdAt: "asc" | "desc" };
        }) =>
          (db.events as FakeEvent[])
            .filter(
              (e) =>
                e.toStatus === where.toStatus &&
                (!where.tableId || where.tableId.in.includes(e.tableId)) &&
                (!where.reservationId || e.reservationId === where.reservationId) &&
                (!where.createdAt || e.createdAt > where.createdAt.gt)
            )
            .sort(byCreatedAt(orderBy)),
        findFirst: async ({
          where,
          orderBy,
        }: {
          where: {
            tableId?: string;
            toStatus: string;
            reservationId?: string;
            createdAt?: { gt: Date };
          };
          orderBy?: { createdAt: "asc" | "desc" };
        }) =>
          (db.events as FakeEvent[])
            .filter(
              (e) =>
                e.toStatus === where.toStatus &&
                (!where.tableId || e.tableId === where.tableId) &&
                (!where.reservationId || e.reservationId === where.reservationId) &&
                (!where.createdAt || e.createdAt > where.createdAt.gt)
            )
            .sort(byCreatedAt(orderBy))[0] ?? null,
      },
      reservation: {
        findFirst: async ({ where }: { where: { id: string; status: string } }) => {
          const found = (db.bookings as FakeBooking[]).find(
            (b) => b.id === where.id && b.status === where.status
          );
          if (!found) return null;
          const { memberIds, ...booking } = found;
          return {
            ...booking,
            combination: memberIds ? { members: memberIds.map((tableId) => ({ tableId })) } : null,
          };
        },
      },
    }),
}));

const actor = { type: "staff" as const, id: "user-1" };

const booking = (over: Partial<FakeBooking> = {}): FakeBooking => ({
  id: "res-1",
  venueId: "venue-1",
  tableId: "t1",
  status: "CONFIRMED",
  startTime: at(90),
  ...over,
});

const sat = (tableId: string, reservationId: string | null, minutesAgo = 80): FakeEvent => ({
  tableId,
  venueId: "venue-1",
  toStatus: "OCCUPIED",
  reservationId,
  createdAt: at(minutesAgo),
});

/** The booking as the API reads it. */
const current = (id: string, over: Record<string, unknown> = {}) => {
  const { tableId, memberIds, startTime } = (db.bookings as FakeBooking[]).find(
    (b) => b.id === id
  )!;
  return {
    id,
    status: "CONFIRMED",
    tableId,
    startTime: startTime.toISOString(),
    ...(memberIds ? { combinedTableIds: memberIds } : {}),
    ...over,
  };
};

const updateByStaff = vi.fn();
const getById = vi.fn();
const logger = { error: vi.fn(), warn: vi.fn() };

const schedule = vi.fn();

const completion = () =>
  createDepartedPartyCompletion({
    schedule,
    transitions: { updateByStaff },
    reservations: { getById },
    logger,
  });

/** Clears the table, and lets the undo window pass if the booking is to be completed. */
async function clear(tableId: string) {
  const undo = await completion().tableCleared(tableId, actor, NOW);
  const [job] = schedule.mock.calls;
  if (job) await completion().complete(job[1]);
  return undo;
}

beforeEach(() => {
  vi.clearAllMocks();
  schedule.mockReset().mockResolvedValue(undefined);
  db.statuses = { t1: "DIRTY" };
  db.events = [sat("t1", "res-1")];
  db.bookings = [booking()];
  getById.mockImplementation(async (id: string) => current(id));
  updateByStaff.mockResolvedValue({ success: true });
});

describe("departed party completion", () => {
  it("completes the booking seated at the cleared table", async () => {
    await clear("t1");

    expect(updateByStaff.mock.calls).toEqual([[current("res-1"), { status: "COMPLETED" }, actor]]);
  });

  it.each(["COMPLETED", "CANCELLED", "NO_SHOW", "PENDING"])(
    "leaves a %s booking alone",
    async (status) => {
      db.bookings = [booking({ status })];

      await clear("t1");

      expect(updateByStaff).not.toHaveBeenCalled();
    }
  );

  it("does nothing for a party seated with no booking", async () => {
    db.events = [sat("t1", null)];

    await clear("t1");

    expect(updateByStaff).not.toHaveBeenCalled();
  });

  it("does not complete an earlier party's booking after a later sitting", async () => {
    db.events = [sat("t1", "res-1", 300), sat("t1", null, 30)];

    await clear("t1");

    expect(updateByStaff).not.toHaveBeenCalled();
  });

  it("leaves a booking that has since moved to another table", async () => {
    db.bookings = [booking({ tableId: "t9" })];

    await clear("t1");

    expect(updateByStaff).not.toHaveBeenCalled();
  });

  it("leaves a booking still far ahead, as after seating the wrong one", async () => {
    db.bookings = [booking({ startTime: at(-180) })];

    await clear("t1");

    expect(updateByStaff).not.toHaveBeenCalled();
  });

  it("waits while the party still holds another joined table", async () => {
    db.bookings = [booking({ memberIds: ["t1", "t2"] })];
    db.events = [sat("t1", "res-1"), sat("t2", "res-1")];
    db.statuses = { t1: "DIRTY", t2: "OCCUPIED" };

    await clear("t1");

    expect(updateByStaff).not.toHaveBeenCalled();
  });

  it("completes when the last joined table is cleared, from a member table", async () => {
    db.bookings = [booking({ memberIds: ["t1", "t2"] })];
    db.events = [sat("t1", "res-1"), sat("t2", "res-1")];
    db.statuses = { t1: "DIRTY", t2: "DIRTY" };

    await clear("t2");

    expect(updateByStaff).toHaveBeenCalledTimes(1);
  });

  it("ignores a joined table that someone else is using", async () => {
    db.bookings = [booking({ memberIds: ["t1", "t2"] })];
    db.events = [sat("t1", "res-1"), sat("t2", null, 20)];
    db.statuses = { t1: "DIRTY", t2: "OCCUPIED" };

    await clear("t1");

    expect(updateByStaff).toHaveBeenCalledTimes(1);
  });

  it("holds the completion for five minutes, and says so (#14683)", async () => {
    const undo = await completion().tableCleared("t1", actor, NOW);

    expect(undo).toEqual({ reservationId: "res-1", forMs: 300_000 });
    expect(updateByStaff).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledExactlyOnceWith(
      JOB_TYPES.DEPARTED_PARTY,
      {
        tableId: "t1",
        reservationId: "res-1",
        venueId: "venue-1",
        clearedAt: NOW.toISOString(),
        startTime: at(90).toISOString(),
        actor,
      },
      300_000,
      expect.not.stringContaining(":")
    );
  });

  it("offers no undo when nobody's booking is to be completed", async () => {
    db.events = [sat("t1", null)];

    expect(await completion().tableCleared("t1", actor, NOW)).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("leaves the booking open when the party was put back at the table (#14683)", async () => {
    await completion().tableCleared("t1", actor, NOW);
    db.events.push(sat("t1", "res-1", -1));

    await completion().complete(schedule.mock.calls[0]![1]);

    expect(updateByStaff).not.toHaveBeenCalled();
  });

  it("still completes when someone else has sat down since", async () => {
    await completion().tableCleared("t1", actor, NOW);
    db.events.push(sat("t1", "res-2", -4));

    await completion().complete(schedule.mock.calls[0]![1]);

    expect(updateByStaff).toHaveBeenCalledOnce();
  });

  it.each([
    ["another time", { startTime: at(-10_000).toISOString() }],
    ["another table", { tableId: "t8" }],
  ])("leaves a booking moved to %s meanwhile", async (_case, moved) => {
    await completion().tableCleared("t1", actor, NOW);
    getById.mockResolvedValueOnce(current("res-1", moved));

    await completion().complete(schedule.mock.calls[0]![1]);

    expect(updateByStaff).not.toHaveBeenCalled();
  });

  it("gives a second clear its own window", async () => {
    await completion().tableCleared("t1", actor, NOW);
    await completion().tableCleared("t1", actor, at(-3));

    const [first, second] = schedule.mock.calls.map((job) => job[3]);
    expect(first).not.toBe(second);
  });

  it("completes at once, with no undo, when the wait cannot be scheduled", async () => {
    schedule.mockRejectedValueOnce(new Error("queue down"));

    expect(await completion().tableCleared("t1", actor, NOW)).toBeNull();

    expect(updateByStaff).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalled();
  });

  it("never fails the clear itself", async () => {
    schedule.mockRejectedValueOnce(new Error("queue down"));
    updateByStaff.mockRejectedValueOnce(new Error("database down"));

    await expect(completion().tableCleared("t1", actor, NOW)).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalled();
  });

  it("fails the job when completing fails, so it is tried again", async () => {
    updateByStaff.mockRejectedValueOnce(new Error("database down"));

    await expect(clear("t1")).rejects.toThrow("database down");
  });

  it("logs a refused completion", async () => {
    updateByStaff.mockResolvedValueOnce({ success: false, refusal: { reason: "conflict" } });

    await clear("t1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: "res-1" }),
      expect.any(String)
    );
  });
});

describe("partyCame (#14683, #15077)", () => {
  const cleared = (minutesAgo: number): FakeEvent => ({
    ...sat("t1", null, minutesAgo),
    toStatus: "DIRTY",
  });
  const minutesFromNow = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
  const ask = (startTime = minutesFromNow(-90)) =>
    partyCame({ id: "res-1", venueId: "venue-1", startTime: startTime.toISOString() });

  it("is true just after its table was cleared", async () => {
    db.events.push(cleared(2));
    expect(await ask()).toBe(true);
  });

  // An edit inside the undo window leaves the booking CONFIRMED for good.
  it("is still true long after the clear, whatever table the booking now has", async () => {
    db.events.push(cleared(60));
    expect(await ask()).toBe(true);
    expect(await ask(minutesFromNow(-60 + 90))).toBe(true);
  });

  it("is false once the booking is moved to a later visit", async () => {
    db.events.push(cleared(60));
    expect(await ask(minutesFromNow(-60 + 91))).toBe(false);
  });

  it("ignores a later party's clear of the same table", async () => {
    // Seated by mistake a day early, then cleared; the clear just now ended another party's meal.
    db.events = [sat("t1", "res-1", 1500), cleared(1495), sat("t1", "res-2", 90), cleared(2)];
    expect(await ask(minutesFromNow(-60))).toBe(false);
  });

  it("is true when any of its joined tables was just cleared", async () => {
    db.events = [
      sat("t1", "res-1"),
      sat("t2", "res-1"),
      { ...cleared(7), tableId: "t2" },
      cleared(1),
    ];
    expect(await ask()).toBe(true);
    db.events.reverse();
    expect(await ask()).toBe(true);
  });

  it("is true while the party still sits there (#15086)", async () => {
    expect(await ask()).toBe(true);
    // Seated two hours early: the meal has begun, whatever time was booked.
    expect(await ask(minutesFromNow(120))).toBe(true);
    // The booking was moved to another day, and nobody cleared the table.
    expect(await ask(minutesFromNow(24 * 60))).toBe(false);
  });

  it.each([["it never sat down", () => (db.events = [cleared(2)])]])(
    "is false when %s",
    async (_case, arrange) => {
      arrange();
      expect(await ask()).toBe(false);
    }
  );
});
