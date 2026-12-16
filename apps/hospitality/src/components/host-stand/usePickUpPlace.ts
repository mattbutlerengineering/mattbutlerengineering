import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Table, WaitlistEntry } from "@mbe/types";
import { tablesThatFit } from "../../utils/seating.js";

/** What the page should say; each event is raised exactly once. */
export type PickUpEvent =
  | { kind: "picked-up"; entry: WaitlistEntry }
  | { kind: "candidate"; entry: WaitlistEntry; table: Table }
  | { kind: "cancelled"; entry: WaitlistEntry }
  | { kind: "no-table-fits"; entry: WaitlistEntry }
  /** Another host seated the party while this one was choosing. */
  | { kind: "entry-gone"; entry: WaitlistEntry }
  /** The table in focus stopped fitting (taken) while this host was choosing. */
  | { kind: "table-taken"; entry: WaitlistEntry; table: Table };

export interface UsePickUpPlaceOptions {
  tables: readonly Table[];
  /** The waiting parties right now; a picked-up party missing from it was seated elsewhere. */
  entries: readonly Pick<WaitlistEntry, "id">[];
  onEvent: (event: PickUpEvent) => void;
  /** Enter on a candidate table. */
  onPlace: (entry: WaitlistEntry, table: Table) => void;
}

interface Picked {
  entry: WaitlistEntry;
  focusedTableId: string;
}

/**
 * Keyboard "pick up and place": Space picks a waiting party up, arrows walk the tables that fit
 * it, Enter places it (the page opens the same SeatDialog a drop does), Escape puts it down.
 * The live feed can end it: the party seated elsewhere, or the focused table taken.
 */
export function usePickUpPlace({ tables, entries, onEvent, onPlace }: UsePickUpPlaceOptions) {
  const [picked, setPicked] = useState<Picked | null>(null);
  // Written synchronously so a second Enter or Escape in the same tick sees the party put down.
  const pickedRef = useRef<Picked | null>(null);
  const tablesRef = useRef(tables);
  const onEventRef = useRef(onEvent);
  const onPlaceRef = useRef(onPlace);
  useEffect(() => {
    tablesRef.current = tables;
    onEventRef.current = onEvent;
    onPlaceRef.current = onPlace;
  });

  const commit = useCallback((next: Picked | null) => {
    pickedRef.current = next;
    setPicked(next);
  }, []);

  const partySize = picked?.entry.partySize;
  const candidates = useMemo(
    () => (partySize === undefined ? undefined : tablesThatFit(tables, partySize)),
    [tables, partySize]
  );
  const candidateIds = useMemo(
    () => (candidates ? new Set(candidates.map((candidate) => candidate.id)) : undefined),
    [candidates]
  );

  const pickUp = useCallback(
    (entry: WaitlistEntry) => {
      if (pickedRef.current) return;
      const first = tablesThatFit(tablesRef.current, entry.partySize)[0];
      if (!first) {
        onEventRef.current({ kind: "no-table-fits", entry });
        return;
      }
      commit({ entry, focusedTableId: first.id });
      onEventRef.current({ kind: "picked-up", entry });
    },
    [commit]
  );

  const move = useCallback(
    (direction: 1 | -1) => {
      const current = pickedRef.current;
      if (!current) return;
      const list = tablesThatFit(tablesRef.current, current.entry.partySize);
      if (list.length === 0) return;
      const index = list.findIndex((table) => table.id === current.focusedTableId);
      const target = list[(index + direction + list.length) % list.length];
      if (!target) return;
      commit({ ...current, focusedTableId: target.id });
      onEventRef.current({ kind: "candidate", entry: current.entry, table: target });
    },
    [commit]
  );

  const place = useCallback(() => {
    const current = pickedRef.current;
    if (!current) return;
    const target = tablesThatFit(tablesRef.current, current.entry.partySize).find(
      (table) => table.id === current.focusedTableId
    );
    commit(null);
    if (target) onPlaceRef.current(current.entry, target);
  }, [commit]);

  const cancel = useCallback(() => {
    const current = pickedRef.current;
    if (!current) return;
    commit(null);
    onEventRef.current({ kind: "cancelled", entry: current.entry });
  }, [commit]);

  // The live feed moved under the host: end the pick-up with a sentence, never silently.
  useEffect(() => {
    const current = pickedRef.current;
    if (!current) return;
    const { entry, focusedTableId } = current;
    if (!entries.some((candidate) => candidate.id === entry.id)) {
      commit(null);
      onEventRef.current({ kind: "entry-gone", entry });
      return;
    }
    const stillFits = tablesThatFit(tables, entry.partySize).some(
      (table) => table.id === focusedTableId
    );
    if (stillFits) return;
    const taken = tables.find((table) => table.id === focusedTableId);
    commit(null);
    if (taken) onEventRef.current({ kind: "table-taken", entry, table: taken });
    else onEventRef.current({ kind: "cancelled", entry });
  }, [tables, entries, commit]);

  return {
    picked,
    pickedEntryId: picked?.entry.id,
    focusedTableId: picked?.focusedTableId,
    candidateIds,
    pickUp,
    move,
    place,
    cancel,
  };
}
