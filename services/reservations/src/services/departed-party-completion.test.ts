import { describe, it, expect, vi, beforeEach } from "vitest";
import { completeDepartedParty } from "./departed-party-completion.js";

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
        findFirst: async ({ where }: { where: { tableId: string; toStatus: string } }) =>
          (db.events as FakeEvent[])
            .filter((e) => e.tableId === where.tableId && e.toStatus === where.toStatus)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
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

const updateByStaff = vi.fn();
const getById = vi.fn();
const logger = { error: vi.fn(), warn: vi.fn() };

const clear = (tableId: string) =>
  completeDepartedParty(
    tableId,
    actor,
    { transitions: { updateByStaff }, reservations: { getById }, logger },
    NOW
  );

beforeEach(() => {
  vi.clearAllMocks();
  db.statuses = { t1: "DIRTY" };
  db.events = [sat("t1", "res-1")];
  db.bookings = [booking()];
  getById.mockImplementation(async (id: string) => ({ id }));
  updateByStaff.mockResolvedValue({ success: true });
});

describe("completeDepartedParty", () => {
  it("completes the booking seated at the cleared table", async () => {
    await clear("t1");

    expect(updateByStaff.mock.calls).toEqual([[{ id: "res-1" }, { status: "COMPLETED" }, actor]]);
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

  it("logs and resolves when completing fails", async () => {
    const failure = new Error("db down");
    updateByStaff.mockRejectedValue(failure);

    await expect(clear("t1")).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      { err: failure, tableId: "t1" },
      expect.stringContaining("Completing the departed party")
    );
  });

  it("logs a refused completion", async () => {
    updateByStaff.mockResolvedValue({ success: false, refusal: { kind: "unavailable" } });

    await clear("t1");

    expect(logger.warn).toHaveBeenCalledWith(
      { tableId: "t1", reservationId: "res-1", refusal: { kind: "unavailable" } },
      expect.stringContaining("refused")
    );
  });
});
