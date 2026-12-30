import { describe, it, expect, vi } from "vitest";
import type { Guest, Table } from "@mbe/types";
import { defaultT } from "../../i18n/default-t.js";
import { createWalkInChatAdapter, type WalkInBindings } from "./walk-in-chat-adapter.js";

const table = (id: string, capacity: number, status = "AVAILABLE") =>
  ({
    id,
    name: id,
    capacity,
    minCovers: 1,
    maxCovers: capacity,
    isActive: true,
    status,
  }) as unknown as Table;

// Nothing seats 8 here, and the 6-top is occupied.
const TABLES = [table("t2", 2), table("t4", 4), table("t6", 6, "OCCUPIED")];

const ANA = { id: "g-ana", name: "Ana Garcia" } as Guest;

const DRAFT = {
  guestId: "",
  guestName: "",
  partySize: "2",
  tableId: "t2",
  occasion: "none",
  seatingPreference: "no_preference",
};

function setup(overrides: Partial<WalkInBindings> = {}) {
  const order: string[] = [];
  const bindings: WalkInBindings = {
    tables: TABLES,
    combinations: [],
    draft: DRAFT,
    api: { guests: { get: vi.fn(async () => ANA) } } as unknown as WalkInBindings["api"],
    guestCache: new Map(),
    t: defaultT,
    setGuestName: vi.fn((v: string) => void order.push(`name:${v}`)),
    handlePartySizeChange: vi.fn((n: number) => void order.push(`party:${n}`)),
    setTableId: vi.fn((id: string) => void order.push(`table:${id}`)),
    setOccasion: vi.fn(),
    setSeatingPreference: vi.fn(),
    handlePick: vi.fn((g: Guest) => void order.push(`pick:${g.id}`)),
    ...overrides,
  };
  return { adapter: createWalkInChatAdapter(bindings), bindings, order };
}

const patch = (data: Record<string, string>) => ({ form: "walkIn" as const, data });

describe("createWalkInChatAdapter", () => {
  it("reads its draft as flat strings", () => {
    const { adapter } = setup();
    expect(adapter.form).toBe("walkIn");
    expect(adapter.draftOf()).toEqual(DRAFT);
  });

  it("applies a party of 8 even though no table seats it, leaving the table unfilled", async () => {
    const { adapter } = setup();
    expect(await adapter.validate(patch({ partySize: "8" }), { draft: DRAFT })).toEqual({
      kind: "applied",
      data: { partySize: "8" },
    });
  });

  it.each(["0", "2.5", "x"])("rejects a party of %s: not a positive whole number", async (v) => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ partySize: v }), { draft: DRAFT });
    expect(out.kind).toBe("rejected");
    if (out.kind === "rejected") expect(out.errors.partySize).toBeDefined();
  });

  it("applies a party size larger than the dialog's preset buttons (#11031-party-size)", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ partySize: "12" }), { draft: DRAFT });
    expect(out.kind).toBe("applied");
  });

  it("applies a table that fits the patched party", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ partySize: "4", tableId: "t4" }), { draft: DRAFT });
    expect(out.kind).toBe("applied");
  });

  it("rejects a table when none fits the party, saying so", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ partySize: "8", tableId: "t4" }), { draft: DRAFT });
    expect(out).toMatchObject({
      kind: "rejected",
      errors: { tableId: expect.stringContaining("No table") },
    });
  });

  it("rejects a table that is too small, occupied or unknown", async () => {
    const { adapter } = setup();
    for (const tableId of ["t2", "t6", "nope"]) {
      const out = await adapter.validate(patch({ partySize: "4", tableId }), { draft: DRAFT });
      expect(out.kind).toBe("rejected");
    }
  });

  it("rejects an archived (inactive, still AVAILABLE) table as a candidate (#11194)", async () => {
    const archived = { ...table("t4-old", 4), isActive: false } as unknown as Table;
    const { adapter } = setup({ tables: [archived] });
    const out = await adapter.validate(patch({ partySize: "4", tableId: "t4-old" }), {
      draft: DRAFT,
    });
    expect(out.kind).toBe("rejected");
  });

  it("judges a table patch against the party in the draft it lands on", async () => {
    const { adapter } = setup();
    const handEdited = { ...DRAFT, partySize: "4", tableId: "t4" };
    expect((await adapter.validate(patch({ tableId: "t4" }), { draft: handEdited })).kind).toBe(
      "applied"
    );
    expect((await adapter.validate(patch({ tableId: "t2" }), { draft: handEdited })).kind).toBe(
      "rejected"
    );
  });

  it("rejects values that are not options", async () => {
    const { adapter } = setup();
    const bad: Record<string, string>[] = [{ occasion: "wedding" }, { seatingPreference: "roof" }];
    for (const data of bad) {
      expect((await adapter.validate(patch(data), { draft: DRAFT })).kind).toBe("rejected");
    }
  });

  it("resolves a guest through guests.get and rejects when the lookup fails", async () => {
    const { adapter, bindings } = setup();
    expect((await adapter.validate(patch({ guestId: "g-ana" }), { draft: DRAFT })).kind).toBe(
      "applied"
    );
    expect(bindings.api.guests.get).toHaveBeenCalledWith("g-ana");
    expect(bindings.guestCache.get("g-ana")).toBe(ANA);

    const failing = setup({
      api: {
        guests: {
          get: vi.fn(async () => {
            throw new Error("down");
          }),
        },
      } as unknown as WalkInBindings["api"],
    });
    const out = await failing.adapter.validate(patch({ guestId: "g-x" }), { draft: DRAFT });
    expect(out).toMatchObject({ kind: "rejected", errors: { guestId: expect.any(String) } });
  });

  it("commits party size first so an explicit table beats the re-picked one, then the guest", async () => {
    const { adapter, order, bindings } = setup();
    await adapter.validate(patch({ guestId: "g-ana" }), { draft: DRAFT });
    adapter.commit({
      guestName: "Ana",
      guestId: "g-ana",
      tableId: "t4",
      partySize: "4",
      occasion: "birthday",
      seatingPreference: "booth",
    });
    expect(order).toEqual(["party:4", "table:t4", "pick:g-ana", "name:Ana"]);
    expect(bindings.setOccasion).toHaveBeenCalledWith("birthday");
    expect(bindings.setSeatingPreference).toHaveBeenCalledWith("booth");
  });
});

it("accepts a join for a party no single table seats (#15279)", async () => {
  const join = {
    id: "join-1",
    name: "Pair",
    tableIds: ["t4", "t4b"],
    minSeats: 5,
    maxSeats: 8,
    isActive: true,
  } as WalkInBindings["combinations"][number];
  const { adapter } = setup({ tables: [table("t4", 4), table("t4b", 4)], combinations: [join] });
  const data = { partySize: "8", tableId: "join-1" };
  expect(await adapter.validate(patch(data), { draft: DRAFT })).toEqual({ kind: "applied", data });
});
