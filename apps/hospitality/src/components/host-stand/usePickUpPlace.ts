import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Table, WaitlistEntry } from "@mbe/types";
import { tablesThatFit } from "../../utils/seating.js";

export type PickUpEvent =
  | { type: "picked-up"; entry: WaitlistEntry }
  | { type: "no-table-fits"; entry: WaitlistEntry }
  | { type: "focused"; entry: WaitlistEntry; table: Table }
  | { type: "place"; entry: WaitlistEntry; table: Table }
  | { type: "cancelled"; entry: WaitlistEntry }
  /** Another host seated or removed the party mid-selection. */
  | { type: "entry-gone"; entry: WaitlistEntry }
  /** The table being offered stopped being free mid-selection. */
  | { type: "table-taken"; entry: WaitlistEntry; table: Table };

export interface UsePickUpPlaceOptions {
  /** The active plan's tables; the candidate list is re-derived from them on every change. */
  tables: readonly Table[];
  /** Parties still waiting: a picked-up party that leaves this list ends the pick-up. */
  waiting: readonly WaitlistEntry[];
  onEvent: (event: PickUpEvent) => void;
}

interface Held {
  entry: WaitlistEntry;
  focusedId: string;
}

/**
 * Keyboard "pick up and place" for a waiting party: pick up, step through the tables that fit
 * (smallest first), place or put down. Pure state plus typed events; the page owns announcing,
 * focus and the dialog. A ref mirrors the state so a repeated Enter or Escape in one tick fires once.
 */
export function usePickUpPlace({ tables, waiting, onEvent }: UsePickUpPlaceOptions) {
  const [held, setHeld] = useState<Held | null>(null);
  const heldRef = useRef<Held | null>(null);
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  const commit = useCallback((next: Held | null) => {
    heldRef.current = next;
    setHeld(next);
  }, []);

  const candidates = useMemo(
    () => (held ? tablesThatFit(tables, held.entry.partySize) : []),
    [held, tables]
  );
  const candidatesRef = useRef(candidates);
  useEffect(() => {
    candidatesRef.current = candidates;
  }, [candidates]);

  const present = held ? waiting.some((entry) => entry.id === held.entry.id) : false;
  const focused = held ? candidates.find((table) => table.id === held.focusedId) : undefined;
  const active = held !== null && present && focused !== undefined;

  // Mid-selection changes arrive through the live feed: end the pick-up with one event.
  useEffect(() => {
    if (!held || active) return;
    if (!present) onEventRef.current({ type: "entry-gone", entry: held.entry });
    else {
      const lost = tables.find((table) => table.id === held.focusedId);
      if (lost) onEventRef.current({ type: "table-taken", entry: held.entry, table: lost });
      else onEventRef.current({ type: "no-table-fits", entry: held.entry });
    }
    // Clearing here is the lifecycle end of a pick-up the data ended, not derivable at render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    commit(null);
  }, [held, active, present, tables, commit]);

  const pickUp = useCallback(
    (entry: WaitlistEntry) => {
      if (heldRef.current) return;
      const fits = tablesThatFit(tables, entry.partySize);
      const first = fits[0];
      if (!first) {
        onEventRef.current({ type: "no-table-fits", entry });
        return;
      }
      candidatesRef.current = fits;
      commit({ entry, focusedId: first.id });
      onEventRef.current({ type: "picked-up", entry });
    },
    [tables, commit]
  );

  const move = useCallback(
    (direction: 1 | -1) => {
      const current = heldRef.current;
      const list = candidatesRef.current;
      if (!current || list.length === 0) return;
      const index = list.findIndex((table) => table.id === current.focusedId);
      const next = list[(index + direction + list.length) % list.length];
      if (!next) return;
      commit({ ...current, focusedId: next.id });
      onEventRef.current({ type: "focused", entry: current.entry, table: next });
    },
    [commit]
  );

  const choose = useCallback(() => {
    const current = heldRef.current;
    if (!current) return;
    const table = candidatesRef.current.find((candidate) => candidate.id === current.focusedId);
    if (!table) return;
    commit(null);
    onEventRef.current({ type: "place", entry: current.entry, table });
  }, [commit]);

  const cancel = useCallback(() => {
    const current = heldRef.current;
    if (!current) return;
    commit(null);
    onEventRef.current({ type: "cancelled", entry: current.entry });
  }, [commit]);

  const candidateIds = useMemo(
    () => (active ? new Set(candidates.map((table) => table.id)) : undefined),
    [active, candidates]
  );

  return {
    held: active ? held : null,
    candidateIds,
    focusedTableId: active ? held.focusedId : null,
    pickUp,
    move,
    choose,
    cancel,
  };
}
