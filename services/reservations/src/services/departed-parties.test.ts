import { describe, expect, it, vi } from "vitest";
import { departuresOf, loadTaken, type SittingBooking } from "./departed-parties.js";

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

  it("holds only the table a joined party is still at", async () => {
    const combination = { members: [{ tableId: "t1" }, { tableId: "t2" }] };
    const events = [seated(-28), seated(-28, "r1", "t2"), cleared(-5)];
    const [taken] = await loadTaken(db(events, { t2: "OCCUPIED" }), "v1", NOW, [
      { ...row, combination },
    ]);
    expect(taken).toMatchObject({ tableId: "t2", occupiedTableIds: ["t2"], endTime: at(60) });
  });
});
