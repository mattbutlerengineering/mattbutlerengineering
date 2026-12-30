import { useRef, useState } from "react";
import { describeApiError } from "../lib/describe-api-error.js";

interface VenueSaveState {
  readonly isSaving: boolean;
  readonly error: string | null;
}

const IDLE: VenueSaveState = { isSaving: false, error: null };

/**
 * The save state of a settings card, kept per venue. The card stays mounted when staff switch
 * venues, so one shared state would show a late failure, or a running save, on the wrong venue.
 */
export function useVenueSave(venueId: string | null | undefined) {
  const [saves, setSaves] = useState<Readonly<Record<string, VenueSaveState>>>({});
  const runningRef = useRef<readonly string[]>([]);
  const { isSaving, error: saveError } = (venueId && saves[venueId]) || IDLE;

  /** Runs `write` for the selected venue. True once it is saved; false if it failed or one is running. */
  const save = async (write: () => Promise<unknown>): Promise<boolean> => {
    if (!venueId || runningRef.current.includes(venueId)) return false;
    const settle = (state: VenueSaveState) =>
      setSaves((current) => ({ ...current, [venueId]: state }));
    runningRef.current = [...runningRef.current, venueId];
    settle({ isSaving: true, error: null });
    try {
      await write();
      settle(IDLE);
      return true;
    } catch (err) {
      settle({ isSaving: false, error: describeApiError(err).detail });
      return false;
    } finally {
      runningRef.current = runningRef.current.filter((id) => id !== venueId);
    }
  };

  const clearError = () => {
    if (venueId && saveError) setSaves((current) => ({ ...current, [venueId]: IDLE }));
  };

  return { isSaving, saveError, save, clearError };
}
