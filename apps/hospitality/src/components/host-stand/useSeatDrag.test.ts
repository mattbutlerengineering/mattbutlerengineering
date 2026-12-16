import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Table, WaitlistEntry } from "@mbe/types";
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
const at = (clientX: number, clientY: number) => ({ clientX, clientY }) as PointerEvent;

describe("useSeatDrag", () => {
  it("starts a drag exposing only fitting tables as candidates", () => {
    const { result } = setup();
    act(() => result.current.start(entry, at(10, 20)));
    expect(result.current.drag).toEqual({ entry, x: 10, y: 20 });
    expect([...(result.current.candidateIds ?? [])].sort()).toEqual(["t4", "t6"]);
  });

  it("moves the ghost with the pointer", () => {
    const { result } = setup();
    act(() => result.current.start(entry, at(10, 20)));
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 50, clientY: 60 }));
    });
    expect(result.current.drag).toMatchObject({ x: 50, y: 60 });
  });

  it("drop on a fitting table reports it and ends the drag", () => {
    const { result, onDrop } = setup();
    act(() => result.current.start(entry, at(0, 0)));
    act(() => result.current.drop("t4"));
    expect(onDrop).toHaveBeenCalledWith(entry, tables[1]);
    expect(result.current.drag).toBeNull();
    expect(result.current.candidateIds).toBeUndefined();
  });

  it("drop on a non-fitting table cancels with not-a-fit", () => {
    const { result, onDrop, onCancel } = setup();
    act(() => result.current.start(entry, at(0, 0)));
    act(() => result.current.drop("t2"));
    expect(onDrop).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledWith("not-a-fit", entry);
    expect(result.current.drag).toBeNull();
  });

  it("drop on empty floor cancels with not-a-table", () => {
    const { result, onCancel } = setup();
    act(() => result.current.start(entry, at(0, 0)));
    act(() => result.current.drop(null));
    expect(onCancel).toHaveBeenCalledWith("not-a-table", entry);
  });

  it("does not start when no table fits and says so", () => {
    const { result, onCancel } = setup();
    const huge = { ...entry, partySize: 20 } as WaitlistEntry;
    act(() => result.current.start(huge, at(0, 0)));
    expect(result.current.drag).toBeNull();
    expect(onCancel).toHaveBeenCalledWith("no-table-fits", huge);
  });

  it("Escape cancels the drag silently", () => {
    const { result, onDrop, onCancel } = setup();
    act(() => result.current.start(entry, at(0, 0)));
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
    act(() => result.current.start(entry, at(0, 0)));
    current = [table("t2", 2), table("t4", 4, "OCCUPIED"), table("t6", 6)];
    rerender();
    expect([...(result.current.candidateIds ?? [])]).toEqual(["t6"]);
    act(() => result.current.drop("t4"));
    expect(onDrop).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledWith("not-a-fit", entry);
  });
});
