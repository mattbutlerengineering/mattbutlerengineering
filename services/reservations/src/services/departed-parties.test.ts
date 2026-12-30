import { describe, expect, it, vi } from "vitest";
import { departuresOf, loadTaken, sittingsOf, type SittingBooking } from "./departed-parties.js";
import { checkTableConflict } from "./slot-rules.js";

const NOW = new Date("2026-12-15T19:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

interface Event {
  tableId: string;
  toStatus: string;
  createdAt: Date;
  reservationId: string | null;
}
const seated = (minutes: number, reservationId: string | null = "r1", tableId = "t1"): Event => ({
  tableId,
  toStatus: "OCCUPIED",
  createdAt: at(minutes),
  reservationId,
});
const cleared = (minutes: number, tableId = "t1"): Event => ({
  tableId,
  toStatus: "DIRTY",
  createdAt: at(minutes),
  reservationId: null,
});

const db = (events: Event[], statuses: Record<string, string> = {}) =>
  ({
    table: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({ id, status: statuses[id] ?? "AVAILABLE" }))
      ),
    },
    tableEvent: { findMany: vi.fn(async () => events) },
  }) as never;

const booking = (over: Partial<SittingBooking> = {}): SittingBooking => ({
  id: "r1",
  tableId: "t1",
  startTime: at(-30),
  endTime: at(60),
  ...over,
});
const departureOf = async (
  events: Event[],
  over: Partial<SittingBooking> = {},
  statuses: Record<string, string> = {}
) => {
  const b = booking(over);
  return (await departuresOf(db(events, statuses), "v1", NOW, [b])).get(b);
};

describe("departuresOf (#14357)", () => {
  it("knows a party that sat and whose table was cleared", async () => {
    expect(await departureOf([seated(-28), cleared(-5)])).toEqual({
      kept: [],
      left: ["t1"],
      leftAt: at(-5),
    });
  });

  it("does not take a guest who never came for one who left", async () => {
    expect(await departureOf([])).toBeUndefined();
    // The party before them sat here and was cleared.
    expect(await departureOf([seated(-100, "r0"), cleared(-35)])).toBeUndefined();
    expect(await departureOf([seated(-35, null), cleared(-32)])).toBeUndefined();
  });

  it("does not take other guests seated at a late party's table for that party", async () => {
    // A walk-in sat here after the booking's time, and was cleared.
    expect(await departureOf([seated(-25, null), cleared(-5)])).toBeUndefined();
    expect(await departureOf([seated(-25, "r2"), cleared(-5)])).toBeUndefined();
  });

  it("still knows a party seated hours ahead of its time", async () => {
    const booked = { startTime: at(-5), endTime: at(85) };
    const rows = [seated(-125), cleared(-85)];
    const client = {
      table: { findMany: vi.fn(async () => [{ id: "t1", status: "AVAILABLE" }]) },
      tableEvent: {
        findMany: vi.fn(async ({ where }: { where: { createdAt: { gte: Date } } }) =>
          rows.filter((e) => e.createdAt >= where.createdAt.gte)
        ),
      },
    } as never;
    const b = booking(booked);
    expect((await departuresOf(client, "v1", NOW, [b])).get(b)).toMatchObject({ leftAt: at(-85) });
  });

  it("counts a party still at its table, also when it is seated again after a clear by mistake", async () => {
    expect(await departureOf([seated(-28)], {}, { t1: "OCCUPIED" })).toBeUndefined();
    const again = [seated(-28), cleared(-10), seated(-8, null)];
    expect(await departureOf(again, {}, { t1: "OCCUPIED" })).toBeUndefined();
  });

  it("knows a party seated early that left before its time", async () => {
    const early = { startTime: at(5), endTime: at(95) };
    expect(await departureOf([seated(-45), cleared(-2)], early)).toMatchObject({ leftAt: at(-2) });
  });

  it("frees a joined party's tables one by one", async () => {
    const joined = { occupiedTableIds: ["t1", "t2"] };
    const events = [seated(-28), seated(-28, "r1", "t2"), cleared(-5)];
    expect(await departureOf(events, joined, { t2: "OCCUPIED" })).toEqual({
      kept: ["t2"],
      left: ["t1"],
      leftAt: at(-5),
    });
    expect(await departureOf([...events, cleared(-1, "t2")], joined)).toMatchObject({
      kept: [],
      leftAt: at(-1),
    });
  });

  it("reads nothing when no booking is under way", async () => {
    const client = db([]) as { tableEvent: { findMany: ReturnType<typeof vi.fn> } };
    const later = booking({ startTime: at(24 * 60), endTime: at(25 * 60) });
    expect((await departuresOf(client as never, "v1", NOW, [later])).size).toBe(0);
    expect(client.tableEvent.findMany).not.toHaveBeenCalled();
  });
});

describe("sittingsOf: where a party is sitting now (#14427)", () => {
  const seatedAt = async (events: Event[], over: Partial<SittingBooking> = {}) => {
    const b = booking({ startTime: at(40), endTime: at(130), ...over });
    const statuses = { t1: "OCCUPIED", t2: "OCCUPIED" };
    return (await sittingsOf(db(events, statuses), "v1", NOW, [b])).get(b)?.seated ?? [];
  };

  it("knows a party seated long before its time", async () => {
    expect(await seatedAt([seated(-5)])).toEqual(["t1"]);
  });

  it("knows a party seated hours before its time, without freeing its table once it is cleared", async () => {
    const hoursAhead = { startTime: at(180), endTime: at(270) };
    expect(await seatedAt([seated(-5)], hoursAhead)).toEqual(["t1"]);
    // Someone seated for the wrong booking must not give the evening's table away.
    expect(await departureOf([seated(-5), cleared(-1)], hoursAhead)).toBeUndefined();
  });

  it("does not take a walk-in or another booking at the table for the party", async () => {
    expect(await seatedAt([seated(-5, null)])).toEqual([]);
    expect(await seatedAt([seated(-5, "r2")])).toEqual([]);
  });

  it("does not guess who sits at the table once it was cleared after the party", async () => {
    expect(await seatedAt([seated(-40), cleared(-10), seated(-5, null)])).toEqual([]);
  });

  it("knows a party that stays past its booked end, until its table is cleared (#14828)", async () => {
    const over = { startTime: at(-100), endTime: at(-10) };
    expect(await seatedAt([seated(-98)], over)).toEqual(["t1"]);
    // Cleared, and the next guests sit there.
    expect(await seatedAt([seated(-98), cleared(-5), seated(-1, null)], over)).toEqual([]);
    // Its planned end already freed the table for the conflict rules.
    expect(await departureOf([seated(-98), cleared(-5)], over)).toBeUndefined();
  });

  it("knows a party that left after its booked end, for staff to put it back (#14683)", async () => {
    const over = booking({ startTime: at(-100), endTime: at(-10) });
    const read = async (events: Event[]) =>
      (await sittingsOf(db(events), "v1", NOW, [over])).get(over)?.departure?.left;
    expect(await read([seated(-98), cleared(-5)])).toEqual(["t1"]);
    // The history does not say that it left.
    expect(await read([seated(-98)])).toBeUndefined();
  });

  it("knows the tables of a joined party", async () => {
    const events = [seated(-5), seated(-5, "r1", "t2")];
    expect(await seatedAt(events, { occupiedTableIds: ["t1", "t2"] })).toEqual(["t1", "t2"]);
  });
});

describe("loadTaken", () => {
  const row = {
    ...booking(),
    id: "r1",
    status: "CONFIRMED" as const,
    updatedAt: at(-60),
    partySize: 2,
    combination: null,
  };

  it("ends a booking for the conflict rules when its party left, and keeps its covers", async () => {
    const events = [seated(-28), cleared(-5)];
    const [taken] = await loadTaken(db(events), "v1", NOW, [row]);
    expect(taken).toMatchObject({ startTime: at(-30), endTime: at(-5), partySize: 2 });
  });

  it("frees the table of a party that left before its time from now on", async () => {
    const early = { ...row, startTime: at(5), endTime: at(95) };
    const [taken] = await loadTaken(db([seated(-45), cleared(-2)]), "v1", NOW, [early]);
    expect(checkTableConflict("t1", NOW, at(90), [taken!], [], NOW)).toBe(false);
  });

  it("holds only the table a joined party is still at", async () => {
    const combination = { members: [{ tableId: "t1" }, { tableId: "t2" }] };
    const events = [seated(-28), seated(-28, "r1", "t2"), cleared(-5)];
    const [taken] = await loadTaken(db(events, { t2: "OCCUPIED" }), "v1", NOW, [
      { ...row, combination },
    ]);
    expect(taken).toMatchObject({ tableId: "t2", occupiedTableIds: ["t2"], endTime: at(60) });
  });
});
