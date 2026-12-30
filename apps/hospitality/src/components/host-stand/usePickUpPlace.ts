import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Table, TableCombination, WaitlistEntry } from "@mbe/types";
import { isPausedPlace, placesThatFit, type SeatingPlace } from "../../utils/seating.js";

/** What the page should say; each event is raised exactly once. */
export type PickUpEvent =
  | { kind: "picked-up"; entry: WaitlistEntry }
  | { kind: "candidate"; entry: WaitlistEntry; place: SeatingPlace }
  | { kind: "cancelled"; entry: WaitlistEntry }
  /** Enter with nothing selected: only paused joins fit. */
  | { kind: "choose-first"; entry: WaitlistEntry }
  | { kind: "no-table-fits"; entry: WaitlistEntry }
  /** Another host seated the party while this one was choosing. */
  | { kind: "entry-gone"; entry: WaitlistEntry }
  /** The table in focus stopped fitting (taken) while this host was choosing. */
  | { kind: "table-taken"; entry: WaitlistEntry; place: SeatingPlace };

export interface UsePickUpPlaceOptions {
  tables: readonly Table[];
  combinations?: readonly TableCombination[];
  pausedTableIds?: ReadonlySet<string>;
  /** The waiting parties right now; a picked-up party missing from it was seated elsewhere. */
  entries: readonly Pick<WaitlistEntry, "id">[];
  onEvent: (event: PickUpEvent) => void;
  /** Enter on a candidate table. */
  onPlace: (entry: WaitlistEntry, place: SeatingPlace) => void;
}

interface Picked {
  entry: WaitlistEntry;
  /** Null when only paused joins fit: the host has to move to one before Enter seats. */
  placeId: string | null;
  /** The table holding keyboard focus: the place's first. */
  focusedTableId: string;
}

const NO_COMBINATIONS: readonly TableCombination[] = [];
const NONE_PAUSED: ReadonlySet<string> = new Set();

/**
 * Keyboard "pick up and place": Space picks a waiting party up, arrows walk the tables and joins
 * that fit it, Enter places it (the page opens the same SeatDialog a drop does), Escape puts it down.
 * The live feed can end it: the party seated elsewhere, or the focused table taken.
 */
export function usePickUpPlace({
  tables,
  combinations = NO_COMBINATIONS,
  pausedTableIds = NONE_PAUSED,
  entries,
  onEvent,
  onPlace,
}: UsePickUpPlaceOptions) {
  const [picked, setPicked] = useState<Picked | null>(null);
  // Written synchronously so a second Enter or Escape in the same tick sees the party put down.
  const pickedRef = useRef<Picked | null>(null);
  const onEventRef = useRef(onEvent);
  const onPlaceRef = useRef(onPlace);
  const fitting = useCallback(
    (partySize: number) => placesThatFit(tables, combinations, partySize),
    [tables, combinations]
  );
  const fittingRef = useRef(fitting);
  useEffect(() => {
    fittingRef.current = fitting;
    onEventRef.current = onEvent;
    onPlaceRef.current = onPlace;
  });

  const commit = useCallback((next: Picked | null) => {
    pickedRef.current = next;
    setPicked(next);
  }, []);

  const partySize = picked?.entry.partySize;
  const candidates = useMemo(
    () => (partySize === undefined ? undefined : fitting(partySize)),
    [fitting, partySize]
  );
  const candidateIds = useMemo(
    () => (candidates ? new Set(candidates.flatMap((place) => place.tableIds)) : undefined),
    [candidates]
  );

  const pickUp = useCallback(
    (entry: WaitlistEntry) => {
      if (pickedRef.current) return;
      const places = fittingRef.current(entry.partySize);
      // A join with a paused table is never preselected (#15279).
      const first =
        places.find((place) => !isPausedPlace(place, pausedTableIds)) ??
        places.find((place) => !place.combinationId);
      const focusedTableId = (first ?? places[0])?.tableIds[0];
      if (!focusedTableId) {
        onEventRef.current({ kind: "no-table-fits", entry });
        return;
      }
      commit({ entry, placeId: first?.id ?? null, focusedTableId });
      onEventRef.current({ kind: "picked-up", entry });
    },
    [commit, pausedTableIds]
  );

  const move = useCallback(
    (direction: 1 | -1) => {
      const current = pickedRef.current;
      if (!current) return;
      const list = fittingRef.current(current.entry.partySize);
      if (list.length === 0) return;
      const at = list.findIndex((place) => place.id === current.placeId);
      const from = at === -1 && direction === -1 ? 0 : at;
      const target = list[(from + direction + list.length) % list.length];
      if (!target) return;
      commit({ ...current, placeId: target.id, focusedTableId: target.tableIds[0] });
      onEventRef.current({ kind: "candidate", entry: current.entry, place: target });
    },
    [commit]
  );

  const place = useCallback(() => {
    const current = pickedRef.current;
    if (!current) return;
    if (current.placeId === null) {
      onEventRef.current({ kind: "choose-first", entry: current.entry });
      return;
    }
    const target = fittingRef
      .current(current.entry.partySize)
      .find((candidate) => candidate.id === current.placeId);
    commit(null);
    if (target) onPlaceRef.current(current.entry, target);
  }, [commit]);

  const cancel = useCallback(() => {
    const current = pickedRef.current;
    if (!current) return;
    commit(null);
    onEventRef.current({ kind: "cancelled", entry: current.entry });
  }, [commit]);

  // The place in focus as last seen, so it can be named once it is gone.
  const focusedRef = useRef<SeatingPlace | null>(null);

  // The live feed moved under the host: end the pick-up with a sentence, never silently.
  useEffect(() => {
    const current = pickedRef.current;
    if (!current) return;
    const { entry, placeId, focusedTableId } = current;
    if (!entries.some((candidate) => candidate.id === entry.id)) {
      commit(null);
      onEventRef.current({ kind: "entry-gone", entry });
      return;
    }
    const places = fitting(entry.partySize);
    const focused = places.find((candidate) => candidate.id === placeId);
    if (focused) {
      focusedRef.current = focused;
      return;
    }
    if (placeId === null && places.length > 0) return;
    commit(null);
    const taken = focusedRef.current;
    if (taken?.id === placeId && tables.some((table) => table.id === focusedTableId))
      onEventRef.current({ kind: "table-taken", entry, place: taken });
    else onEventRef.current({ kind: "cancelled", entry });
  }, [tables, entries, fitting, picked, commit]);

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
