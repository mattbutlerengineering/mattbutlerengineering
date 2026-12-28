import { useState, useCallback } from "react";

export interface TimelineReservationEntry {
  reservationId: string;
  tableIndex: number;
}

export interface UseTimelineKeyboardParams {
  entries: TimelineReservationEntry[];
  onActivate?: (reservationId: string) => void;
  /** An arrow key moved to this booking. */
  onMove?: (reservationId: string) => void;
  /** The booking that is open, however it was opened. The arrow keys go on from it. */
  selectedId?: string | null | undefined;
}

export interface UseTimelineKeyboardResult {
  focusedId: string | null;
  setFocusedId: (id: string | null) => void;
  handleKeyDown: (e: React.KeyboardEvent) => void;
}

export function useTimelineKeyboard({
  entries,
  onActivate,
  onMove,
  selectedId,
}: UseTimelineKeyboardParams): UseTimelineKeyboardResult {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [lastSelectedId, setLastSelectedId] = useState(selectedId);
  if (selectedId !== lastSelectedId) {
    setLastSelectedId(selectedId);
    if (selectedId && focusedId !== null) setFocusedId(selectedId);
  }

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (entries.length === 0) return;

      const moveTo = (id: string) => {
        setFocusedId(id);
        onMove?.(id);
      };

      const fromId = focusedId ?? selectedId ?? null;
      const currentIndex = fromId
        ? entries.findIndex((entry) => entry.reservationId === fromId)
        : -1;

      switch (e.key) {
        case "ArrowRight":
          e.preventDefault();
          if (fromId !== null) {
            const nextIdx = Math.min(currentIndex + 1, entries.length - 1);
            const next = entries[nextIdx];
            if (next) moveTo(next.reservationId);
          } else {
            const first = entries[0];
            if (first) moveTo(first.reservationId);
          }
          break;

        case "ArrowLeft":
          e.preventDefault();
          if (fromId !== null) {
            const prevIdx = Math.max(currentIndex - 1, 0);
            const prev = entries[prevIdx];
            if (prev) moveTo(prev.reservationId);
          } else {
            const last = entries[entries.length - 1];
            if (last) moveTo(last.reservationId);
          }
          break;

        case "ArrowDown":
          e.preventDefault();
          if (fromId !== null) {
            const current = entries[currentIndex];
            if (current) {
              // Entries run table by table; a table under a joined party has none of its own.
              const nextRowFirst = entries.find((entry) => entry.tableIndex > current.tableIndex);
              if (nextRowFirst) moveTo(nextRowFirst.reservationId);
            }
          }
          break;

        case "ArrowUp":
          e.preventDefault();
          if (fromId !== null) {
            const current = entries[currentIndex];
            if (current) {
              const prevRowEntries = entries.filter(
                (entry) => entry.tableIndex < current.tableIndex
              );
              const prevRowLast = prevRowEntries[prevRowEntries.length - 1];
              if (prevRowLast) moveTo(prevRowLast.reservationId);
            }
          }
          break;

        case "Enter":
          if (focusedId !== null) {
            onActivate?.(focusedId);
          }
          break;

        case " ":
          e.preventDefault();
          if (focusedId !== null) {
            onActivate?.(focusedId);
          }
          break;

        case "Escape":
          setFocusedId(null);
          break;
      }
    },
    [entries, focusedId, selectedId, onActivate, onMove]
  );

  return { focusedId, setFocusedId, handleKeyDown };
}
