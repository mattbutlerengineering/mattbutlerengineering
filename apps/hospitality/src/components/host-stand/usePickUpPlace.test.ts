import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Table, WaitlistEntry } from "@mbe/types";
import { usePickUpPlace } from "./usePickUpPlace.js";

function table(id: string, capacity: number, status: Table["status"] = "AVAILABLE"): Table {
  return {
    id,
    capacity,
    minCovers: null,
    maxCovers: null,
    status,
    isActive: true,
    name: id,
    tableNumber: id,
  } as unknown as Table;
}
const maya = { id: "w1", guestName: "Maya", partySize: 4 } as WaitlistEntry;
const tables = [table("t6", 6), table("t2", 2), table("t4", 4), table("busy", 8, "OCCUPIED")];

function setup(initial: { tables?: Table[]; waiting?: WaitlistEntry[] } = {}) {
  const onEvent = vi.fn();
  const hook = renderHook(
    (props: { tables: Table[]; waiting: WaitlistEntry[] }) => usePickUpPlace({ ...props, onEvent }),
    { initialProps: { tables: initial.tables ?? tables, waiting: initial.waiting ?? [maya] } }
  );
  return { ...hook, onEvent };
}

describe("usePickUpPlace", () => {
  it("picks up a party and focuses the smallest fitting table first", () => {
    const { result, onEvent } = setup();
    act(() => result.current.pickUp(maya));
    expect(onEvent).toHaveBeenCalledWith({ type: "picked-up", entry: maya });
    expect(result.current.focusedTableId).toBe("t4");
    expect([...(result.current.candidateIds ?? [])]).toEqual(["t4", "t6"]);
  });

  it("says so, and stays down, when no table fits", () => {
    const { result, onEvent } = setup({ tables: [table("t2", 2)] });
    act(() => result.current.pickUp(maya));
    expect(onEvent).toHaveBeenCalledWith({ type: "no-table-fits", entry: maya });
    expect(result.current.candidateIds).toBeUndefined();
  });

  it("moves among fitting tables only and wraps", () => {
    const { result, onEvent } = setup();
    act(() => result.current.pickUp(maya));
    act(() => result.current.move(1));
    expect(result.current.focusedTableId).toBe("t6");
    expect(onEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "focused", table: expect.objectContaining({ id: "t6" }) })
    );
    act(() => result.current.move(1));
    expect(result.current.focusedTableId).toBe("t4");
  });

  it("places once at the focused table, even when Enter repeats", () => {
    const { result, onEvent } = setup();
    act(() => result.current.pickUp(maya));
    act(() => {
      result.current.choose();
      result.current.choose();
    });
    const places = onEvent.mock.calls.filter(([e]) => e.type === "place");
    expect(places).toHaveLength(1);
    expect(places[0]![0].table.id).toBe("t4");
    expect(result.current.candidateIds).toBeUndefined();
  });

  it("cancels with one event and puts everything down", () => {
    const { result, onEvent } = setup();
    act(() => result.current.pickUp(maya));
    act(() => {
      result.current.cancel();
      result.current.cancel();
    });
    expect(onEvent.mock.calls.filter(([e]) => e.type === "cancelled")).toHaveLength(1);
    expect(result.current.focusedTableId).toBeNull();
  });

  it("ends with entry-gone when another host seats the party", () => {
    const { result, rerender, onEvent } = setup();
    act(() => result.current.pickUp(maya));
    rerender({ tables, waiting: [] });
    expect(onEvent).toHaveBeenCalledWith({ type: "entry-gone", entry: maya });
    expect(result.current.candidateIds).toBeUndefined();
  });

  it("ends with table-taken when the focused table stops being free", () => {
    const { result, rerender, onEvent } = setup();
    act(() => result.current.pickUp(maya));
    rerender({
      tables: tables.map((t) => (t.id === "t4" ? table("t4", 4, "OCCUPIED") : t)),
      waiting: [maya],
    });
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "table-taken", entry: maya })
    );
    expect(result.current.focusedTableId).toBeNull();
  });
});
