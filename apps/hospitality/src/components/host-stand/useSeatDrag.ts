import { useCallback, useEffect, useMemo, useState } from "react";
import type { Table, WaitlistEntry } from "@mbe/types";
import { tablesThatFit } from "../../utils/seating.js";

export type SeatDragCancelReason = "no-table-fits" | "not-a-fit" | "not-a-table";

export interface SeatDragState {
  entry: WaitlistEntry;
  /** Pointer position in viewport pixels; the ghost follows it. */
  x: number;
  y: number;
}

export interface UseSeatDragOptions {
  tables: readonly Table[];
  /** A waiting party was dropped on a table that fits it. */
  onDrop: (entry: WaitlistEntry, table: Table) => void;
  /** The drag ended without a valid drop (or could not start); Escape stays silent. */
  onCancel: (reason: SeatDragCancelReason, entry: WaitlistEntry) => void;
}

/**
 * Pointer-driven drag of a waiting party onto a table (pointer events, not HTML5 drag-and-drop,
 * which is unreliable on iOS). The canvas hit-tests the pointer-up and calls `drop`; a pointer-up
 * nobody claims cancels the drag so it can never get stuck.
 */
export function useSeatDrag({ tables, onDrop, onCancel }: UseSeatDragOptions) {
  const [drag, setDrag] = useState<SeatDragState | null>(null);
  const active = drag !== null;
  const partySize = drag?.entry.partySize;

  const candidates = useMemo(
    () => (partySize === undefined ? undefined : tablesThatFit(tables, partySize)),
    [tables, partySize]
  );
  const candidateIds = useMemo(
    () => (candidates ? new Set(candidates.map((candidate) => candidate.id)) : undefined),
    [candidates]
  );

  const start = useCallback(
    (entry: WaitlistEntry, pointer: Pick<PointerEvent, "clientX" | "clientY">) => {
      if (tablesThatFit(tables, entry.partySize).length === 0) {
        onCancel("no-table-fits", entry);
        return;
      }
      setDrag({ entry, x: pointer.clientX, y: pointer.clientY });
    },
    [tables, onCancel]
  );

  const drop = useCallback(
    (tableId: string | null) => {
      if (!drag) return;
      const { entry } = drag;
      setDrag(null);
      if (tableId === null) {
        onCancel("not-a-table", entry);
        return;
      }
      const target = candidates?.find((candidate) => candidate.id === tableId);
      if (target) onDrop(entry, target);
      else onCancel("not-a-fit", entry);
    },
    [drag, candidates, onDrop, onCancel]
  );

  useEffect(() => {
    if (!active) return;
    const onMove = (event: PointerEvent) =>
      setDrag((current) =>
        current ? { ...current, x: event.clientX, y: event.clientY } : current
      );
    const cancel = () => setDrag(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    // The canvas claims a pointer-up synchronously; one it never saw (no canvas, released
    // outside the page) falls through to here on the next frame.
    const onUp = () => requestAnimationFrame(cancel);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onKey);
    };
  }, [active]);

  return { drag, candidateIds, start, drop };
}
