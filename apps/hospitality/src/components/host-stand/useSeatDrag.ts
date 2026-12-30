import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Table, TableCombination, WaitlistEntry } from "@mbe/types";
import { isPausedPlace, placesThatFit, type SeatingPlace } from "../../utils/seating.js";

/** A press must travel this far (px) before it is a drag; less is a tap. */
const DRAG_THRESHOLD_PX = 6;

export type SeatDragCancelReason = "no-table-fits" | "not-a-fit" | "not-a-table";

export interface SeatDragState {
  entry: WaitlistEntry;
  /** Pointer position in viewport pixels; the ghost follows it. */
  x: number;
  y: number;
}

export interface UseSeatDragOptions {
  tables: readonly Table[];
  combinations?: readonly TableCombination[];
  pausedTableIds?: ReadonlySet<string>;
  /** A waiting party was dropped on a table that fits it, alone or joined. */
  onDrop: (entry: WaitlistEntry, place: SeatingPlace) => void;
  /** The drag ended without a valid drop (or could not start); Escape stays silent. */
  onCancel: (reason: SeatDragCancelReason, entry: WaitlistEntry) => void;
}

const NO_COMBINATIONS: readonly TableCombination[] = [];
const NONE_PAUSED: ReadonlySet<string> = new Set();

/**
 * Pointer-driven drag of a waiting party onto a table (pointer events, not HTML5 drag-and-drop,
 * which is unreliable on iOS). The canvas hit-tests the pointer-up and calls `drop`; a pointer-up
 * nobody claims cancels the drag so it can never get stuck.
 */
export function useSeatDrag({
  tables,
  combinations = NO_COMBINATIONS,
  pausedTableIds = NONE_PAUSED,
  onDrop,
  onCancel,
}: UseSeatDragOptions) {
  const [drag, setDrag] = useState<SeatDragState | null>(null);
  const active = drag !== null;
  const partySize = drag?.entry.partySize;

  const candidates = useMemo(
    () => (partySize === undefined ? undefined : placesThatFit(tables, combinations, partySize)),
    [tables, combinations, partySize]
  );
  const candidateIds = useMemo(
    () => (candidates ? new Set(candidates.flatMap((place) => place.tableIds)) : undefined),
    [candidates]
  );

  // A press is "armed" until the pointer travels past the threshold; a tap or secondary
  // button never becomes a drag, so it never toasts.
  const armed = useRef<{ entry: WaitlistEntry; x: number; y: number } | null>(null);
  const [isArmed, setIsArmed] = useState(false);

  const start = useCallback(
    (entry: WaitlistEntry, pointer: Pick<PointerEvent, "clientX" | "clientY" | "button">) => {
      if (pointer.button !== 0) return;
      armed.current = { entry, x: pointer.clientX, y: pointer.clientY };
      setIsArmed(true);
    },
    []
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
      // Single tables come first, so a table that fits alone is taken alone.
      const hits = candidates?.filter((place) => place.tableIds.includes(tableId)) ?? [];
      const target = hits.find((place) => !isPausedPlace(place, pausedTableIds)) ?? hits[0];
      if (target) onDrop(entry, target);
      else onCancel("not-a-fit", entry);
    },
    [drag, candidates, pausedTableIds, onDrop, onCancel]
  );

  useEffect(() => {
    if (!isArmed) return;
    const disarm = () => {
      armed.current = null;
      setIsArmed(false);
    };
    const onMove = (event: PointerEvent) => {
      const press = armed.current;
      if (!press) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD_PX) return;
      disarm();
      if (placesThatFit(tables, combinations, press.entry.partySize).length === 0) {
        onCancel("no-table-fits", press.entry);
        return;
      }
      setDrag({ entry: press.entry, x: event.clientX, y: event.clientY });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", disarm);
    window.addEventListener("pointercancel", disarm);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", disarm);
      window.removeEventListener("pointercancel", disarm);
    };
  }, [isArmed, tables, combinations, onCancel]);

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
