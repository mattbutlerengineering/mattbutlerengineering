import { useEffect, useState } from "react";

/** ADR-057: a load shorter than this shows no placeholder at all. */
export const LOADING_DELAY_MS = 200;

/**
 * True only once `isLoading` has stayed true for `delayMs`. Loads that finish
 * sooner never show a placeholder; when loading ends the result drops at once.
 */
export function useDelayedLoading(isLoading: boolean, delayMs: number = LOADING_DELAY_MS): boolean {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!isLoading) return undefined;
    const timer = setTimeout(() => setElapsed(true), delayMs);
    return () => {
      clearTimeout(timer);
      setElapsed(false);
    };
  }, [isLoading, delayMs]);

  return isLoading && elapsed;
}
