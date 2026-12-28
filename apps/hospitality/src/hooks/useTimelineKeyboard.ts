import { useState, useCallback } from "react";

export interface TimelineReservationEntry {
  reservationId: string;
  tableIndex: number;
}

export interface UseTimelineKeyboardParams {
  entries: TimelineReservationEntry[];
  onActivate?: (reservationId: string) => void;
}

export interface UseTimelineKeyboardResult {
  focusedId: string | null;
  setFocusedId: (id: string | null) => void;
  handleKeyDown: (e: React.KeyboardEvent) => void;
}

export function useTimelineKeyboard({
  entries,
  onActivate,
}: UseTimelineKeyboardParams): UseTimelineKeyboardResult {
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (entries.length === 0) return;

      const currentIndex = focusedId
        ? entries.findIndex((entry) => entry.reservationId === focusedId)
        : -1;

      switch (e.key) {
        case "ArrowRight":
          e.preventDefault();
          if (focusedId !== null) {
            const nextIdx = Math.min(currentIndex + 1, entries.length - 1);
            const next = entries[nextIdx];
            if (next) setFocusedId(next.reservationId);
          } else {
            const first = entries[0];
            if (first) setFocusedId(first.reservationId);
          }
          break;

        case "ArrowLeft":
          e.preventDefault();
          if (focusedId !== null) {
            const prevIdx = Math.max(currentIndex - 1, 0);
            const prev = entries[prevIdx];
            if (prev) setFocusedId(prev.reservationId);
          } else {
            const last = entries[entries.length - 1];
            if (last) setFocusedId(last.reservationId);
          }
          break;

        case "ArrowDown":
          e.preventDefault();
          if (focusedId !== null) {
            const current = entries[currentIndex];
            if (current) {
              // Entries run table by table; a table under a joined party has none of its own.
              const nextRowFirst = entries.find((entry) => entry.tableIndex > current.tableIndex);
              if (nextRowFirst) setFocusedId(nextRowFirst.reservationId);
            }
          }
          break;

        case "ArrowUp":
          e.preventDefault();
          if (focusedId !== null) {
            const current = entries[currentIndex];
            if (current) {
              const prevRowEntries = entries.filter(
                (entry) => entry.tableIndex < current.tableIndex
              );
              const prevRowLast = prevRowEntries[prevRowEntries.length - 1];
              if (prevRowLast) setFocusedId(prevRowLast.reservationId);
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
    [entries, focusedId, onActivate]
  );

  return { focusedId, setFocusedId, handleKeyDown };
}
