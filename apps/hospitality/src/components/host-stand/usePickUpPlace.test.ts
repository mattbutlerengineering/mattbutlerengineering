import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Table, TableCombination, WaitlistEntry } from "@mbe/types";
import { usePickUpPlace, type PickUpEvent } from "./usePickUpPlace.js";

function table(id: string, capacity: number, over: Partial<Table> = {}): Table {
  return {
    id,
    name: id,
    tableNumber: id,
    capacity,
    minCovers: 1,
    maxCovers: capacity,
    status: "AVAILABLE",
    isActive: true,
    ...over,
  } as Table;
}
const maya = { id: "w1", guestName: "Maya", partySize: 4 } as WaitlistEntry;
const TABLES = [
  table("T12", 4),
  table("T3", 2),
  table("T7", 6),
  table("T9", 8, { status: "OCCUPIED" }),
];

function setup(over: { tables?: Table[]; entries?: WaitlistEntry[] } = {}) {
  const events: PickUpEvent[] = [];
  const onPlace = vi.fn();
  const hook = renderHook(
    (props: { tables: Table[]; entries: WaitlistEntry[] }) =>
      usePickUpPlace({ ...props, onEvent: (e) => events.push(e), onPlace }),
    { initialProps: { tables: over.tables ?? TABLES, entries: over.entries ?? [maya] } }
  );
  return { hook, events, onPlace };
}

describe("usePickUpPlace", () => {
  it("picks up, announces once, and offers only fitting tables smallest first", () => {
    const { hook, events } = setup();
    act(() => hook.result.current.pickUp(maya));
    expect(events).toEqual([{ kind: "picked-up", entry: maya }]);
    expect([...(hook.result.current.candidateIds ?? [])]).toEqual(["T12", "T7"]);
    expect(hook.result.current.focusedTableId).toBe("T12");
  });

  it("says no table fits and does not pick up", () => {
    const { hook, events } = setup({ tables: [table("T3", 2)] });
    act(() => hook.result.current.pickUp(maya));
    expect(events).toEqual([{ kind: "no-table-fits", entry: maya }]);
    expect(hook.result.current.candidateIds).toBeUndefined();
  });

  it("moves among candidates with wrap, announcing each table once", () => {
    const { hook, events } = setup();
    act(() => hook.result.current.pickUp(maya));
    act(() => hook.result.current.move(1));
    expect(hook.result.current.focusedTableId).toBe("T7");
    act(() => hook.result.current.move(1));
    expect(hook.result.current.focusedTableId).toBe("T12");
    act(() => hook.result.current.move(-1));
    expect(
      events
        .filter((e) => e.kind === "candidate")
        .map((e) => (e as Extract<PickUpEvent, { kind: "candidate" }>).place.id)
    ).toEqual(["T7", "T12", "T7"]);
  });

  it("places on Enter once, even when pressed twice", () => {
    const { hook, onPlace } = setup();
    act(() => hook.result.current.pickUp(maya));
    act(() => {
      hook.result.current.place();
      hook.result.current.place();
    });
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledWith(maya, expect.objectContaining({ id: "T12" }));
    expect(hook.result.current.candidateIds).toBeUndefined();
  });

  it("cancels with one announcement and clears the pick-up", () => {
    const { hook, events } = setup();
    act(() => hook.result.current.pickUp(maya));
    act(() => hook.result.current.cancel());
    act(() => hook.result.current.cancel());
    expect(events.filter((e) => e.kind === "cancelled")).toEqual([
      { kind: "cancelled", entry: maya },
    ]);
    expect(hook.result.current.candidateIds).toBeUndefined();
  });

  it("ends with table-taken when the focused table stops fitting mid-selection", () => {
    const { hook, events } = setup();
    act(() => hook.result.current.pickUp(maya));
    hook.rerender({
      tables: TABLES.map((t) => (t.id === "T12" ? { ...t, status: "OCCUPIED" as const } : t)),
      entries: [maya],
    });
    expect(events.at(-1)).toMatchObject({ kind: "table-taken", entry: maya });
    expect(hook.result.current.candidateIds).toBeUndefined();
  });

  it("keeps going when a non-focused table is taken", () => {
    const { hook, events } = setup();
    act(() => hook.result.current.pickUp(maya));
    hook.rerender({
      tables: TABLES.map((t) => (t.id === "T7" ? { ...t, status: "OCCUPIED" as const } : t)),
      entries: [maya],
    });
    expect(events).toHaveLength(1);
    expect([...(hook.result.current.candidateIds ?? [])]).toEqual(["T12"]);
  });

  it("ends with entry-gone when the party is seated elsewhere", () => {
    const { hook, events } = setup();
    act(() => hook.result.current.pickUp(maya));
    hook.rerender({ tables: TABLES, entries: [] });
    expect(events.at(-1)).toEqual({ kind: "entry-gone", entry: maya });
    expect(hook.result.current.candidateIds).toBeUndefined();
  });
});

describe("usePickUpPlace with joined tables (#15279)", () => {
  const eight = { ...maya, partySize: 8 } as WaitlistEntry;
  const tables = [table("a", 4), table("b", 4), table("c", 4)];
  const join = (id: string, tableIds: string[]) =>
    ({ id, name: id, tableIds, minSeats: 5, maxSeats: 8, isActive: true }) as TableCombination;

  function pickUp(combinations: TableCombination[], paused: string[]) {
    const onPlace = vi.fn();
    const hook = renderHook(() =>
      usePickUpPlace({
        tables,
        combinations,
        pausedTableIds: new Set(paused),
        entries: [eight],
        onEvent: vi.fn(),
        onPlace,
      })
    );
    act(() => hook.result.current.pickUp(eight));
    return { hook, onPlace };
  }

  it("starts on a join with no paused table", () => {
    const { hook, onPlace } = pickUp([join("ab", ["a", "b"]), join("bc", ["b", "c"])], ["a"]);
    act(() => hook.result.current.place());
    expect(onPlace).toHaveBeenCalledWith(eight, expect.objectContaining({ id: "bc" }));
  });

  it("selects nothing when every join is paused, until the host moves to one", () => {
    const { hook, onPlace } = pickUp([join("ab", ["a", "b"])], ["a"]);
    act(() => hook.result.current.place());
    expect(onPlace).not.toHaveBeenCalled();
    expect(hook.result.current.pickedEntryId).toBe("w1");
    act(() => hook.result.current.move(1));
    act(() => hook.result.current.place());
    expect(onPlace).toHaveBeenCalledWith(eight, expect.objectContaining({ id: "ab" }));
  });
});
