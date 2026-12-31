import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Table, TableCombination, WaitlistEntry } from "@mbe/types";
import { useSeatDrag } from "./useSeatDrag.js";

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
const entry = { id: "w1", guestName: "Maya", partySize: 4 } as WaitlistEntry;
const tables = [table("t2", 2), table("t4", 4), table("t6", 6), table("busy", 8, "OCCUPIED")];

function setup() {
  const onDrop = vi.fn();
  const onCancel = vi.fn();
  const hook = renderHook(() => useSeatDrag({ tables, onDrop, onCancel }));
  return { ...hook, onDrop, onCancel };
}
const at = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0 }) as PointerEvent;
const move = (clientX: number, clientY: number) =>
  act(() => {
    window.dispatchEvent(new MouseEvent("pointermove", { clientX, clientY }));
  });
/** Press, then move past the drag threshold, as a real drag does. */
function begin(
  result: { current: ReturnType<typeof useSeatDrag> },
  e: WaitlistEntry = entry,
  x = 0,
  y = 0
) {
  act(() => result.current.start(e, at(x, y)));
  move(x + 40, y);
}

describe("useSeatDrag", () => {
  it("starts a drag exposing only fitting tables as candidates", () => {
    const { result } = setup();
    begin(result, entry, 10, 20);
    expect(result.current.drag).toEqual({ entry, x: 50, y: 20 });
    expect([...(result.current.candidateIds ?? [])].sort()).toEqual(["t4", "t6"]);
  });

  it("moves the ghost with the pointer", () => {
    const { result } = setup();
    begin(result, entry, 10, 20);
    move(50, 60);
    expect(result.current.drag).toMatchObject({ x: 50, y: 60 });
  });

  it("drop on a fitting table reports it and ends the drag", () => {
    const { result, onDrop } = setup();
    begin(result);
    act(() => result.current.drop("t4"));
    expect(onDrop).toHaveBeenCalledWith(entry, expect.objectContaining({ tableIds: ["t4"] }));
    expect(result.current.drag).toBeNull();
    expect(result.current.candidateIds).toBeUndefined();
  });

  it("drop on a non-fitting table cancels with not-a-fit", () => {
    const { result, onDrop, onCancel } = setup();
    begin(result);
    act(() => result.current.drop("t2"));
    expect(onDrop).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledWith("not-a-fit", entry);
    expect(result.current.drag).toBeNull();
  });

  it("drop on empty floor cancels with not-a-table", () => {
    const { result, onCancel } = setup();
    begin(result);
    act(() => result.current.drop(null));
    expect(onCancel).toHaveBeenCalledWith("not-a-table", entry);
  });

  it("does not start when no table fits and says so", () => {
    const { result, onCancel } = setup();
    const huge = { ...entry, partySize: 20 } as WaitlistEntry;
    begin(result, huge);
    expect(result.current.drag).toBeNull();
    expect(onCancel).toHaveBeenCalledWith("no-table-fits", huge);
  });

  it("Escape cancels the drag silently", () => {
    const { result, onDrop, onCancel } = setup();
    begin(result);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(result.current.drag).toBeNull();
    expect(onDrop).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("a table that stops fitting during the drag is refused on drop", () => {
    const onDrop = vi.fn();
    const onCancel = vi.fn();
    let current = tables;
    const { result, rerender } = renderHook(() =>
      useSeatDrag({ tables: current, onDrop, onCancel })
    );
    begin(result);
    current = [table("t2", 2), table("t4", 4, "OCCUPIED"), table("t6", 6)];
    rerender();
    expect([...(result.current.candidateIds ?? [])]).toEqual(["t6"]);
    act(() => result.current.drop("t4"));
    expect(onDrop).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledWith("not-a-fit", entry);
  });

  it("a tap with no movement starts nothing and says nothing", () => {
    const { result, onCancel, onDrop } = setup();
    act(() => result.current.start(entry, at(5, 5)));
    move(7, 6);
    act(() => {
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 7, clientY: 6 }));
    });
    expect(result.current.drag).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("ignores a non-primary button", () => {
    const { result } = setup();
    act(() => result.current.start(entry, { clientX: 0, clientY: 0, button: 2 } as PointerEvent));
    move(80, 0);
    expect(result.current.drag).toBeNull();
  });
});

describe("useSeatDrag with joined tables (#15279)", () => {
  const eight = { ...entry, partySize: 8 } as WaitlistEntry;
  const four = [table("a", 4), table("b", 4), table("c", 4)];
  const join = (id: string, tableIds: string[]) =>
    ({ id, name: id, tableIds, minSeats: 5, maxSeats: 8, isActive: true }) as TableCombination;

  it("drop on a shared table takes the join with no paused table", () => {
    const onDrop = vi.fn();
    const { result } = renderHook(() =>
      useSeatDrag({
        tables: four,
        combinations: [join("ab", ["a", "b"]), join("bc", ["b", "c"])],
        pausedTableIds: new Set(["a"]),
        onDrop,
        onCancel: vi.fn(),
      })
    );
    begin(result, eight);
    act(() => result.current.drop("b"));
    expect(onDrop).toHaveBeenCalledWith(eight, expect.objectContaining({ combinationId: "bc" }));
  });
});
