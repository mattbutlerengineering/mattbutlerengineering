import { useEffect, useState } from "react";

/**
 * True once `active` has held continuously for `ms`; resets to false the
 * instant `active` goes false, so it tracks "this run has finished", not
 * "this run finished at some point in the past".
 */
export function useSettledAfter(active: boolean, ms: number): boolean {
  const [settled, setSettled] = useState(false);
  // Adjust state during render (React's documented pattern for resetting state
  // when a prop changes) instead of in the effect below, which must only ever
  // start the timer: a setState there too would run on every re-render while
  // active, not just on the active -> inactive edge.
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    if (!active) setSettled(false);
  }

  useEffect(() => {
    if (!active) return undefined;
    const timer = setTimeout(() => setSettled(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);

  return settled;
}
