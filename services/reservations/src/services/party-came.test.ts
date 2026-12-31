import { beforeEach, describe, expect, it, vi } from "vitest";
import { partyCame } from "./party-came.js";

interface FakeEvent {
  tableId: string;
  toStatus: string;
  reservationId: string | null;
  createdAt: Date;
}

interface EventQuery {
  where: {
    tableId?: string;
    reservationId?: string;
    toStatus: string;
    createdAt?: { gt: Date };
  };
  orderBy: { createdAt: "asc" };
}

const NOW = new Date("2026-03-01T20:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000);

const db = vi.hoisted(() => ({ events: [] as unknown[] }));

vi.mock("./database.js", () => ({ prisma: {} }));
vi.mock("./in-venue-transaction.js", () => {
  const find = ({ where }: EventQuery) =>
    (db.events as FakeEvent[])
      .filter(
        (e) =>
          e.toStatus === where.toStatus &&
          (!where.tableId || e.tableId === where.tableId) &&
          (!where.reservationId || e.reservationId === where.reservationId) &&
          (!where.createdAt || e.createdAt > where.createdAt.gt)
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return {
    inVenueTransaction: (_prisma: unknown, _venueId: unknown, fn: (tx: unknown) => unknown) =>
      fn({
        tableEvent: {
          findMany: async (query: EventQuery) => find(query),
          findFirst: async (query: EventQuery) => find(query)[0] ?? null,
        },
      }),
  };
});

const sat = (tableId: string, reservationId: string | null, minutesAgo = 80): FakeEvent => ({
  tableId,
  toStatus: "OCCUPIED",
  reservationId,
  createdAt: at(minutesAgo),
});

beforeEach(() => {
  db.events = [sat("t1", "res-1")];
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
