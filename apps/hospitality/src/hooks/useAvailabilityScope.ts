import type { TFunction } from "i18next";
import { useOutletContext } from "react-router";
import type { AvailabilityConfigSaveResult, AvailabilityConfigState } from "@mbe/types";
import type { CloseTarget } from "../components/availability/availability-address.js";
import { describeApiError } from "../lib/describe-api-error.js";

/**
 * Where the config read stands, with the facts each standing has. Discriminated on `load`;
 * `refresh()` is the retry.
 *
 * - `noVenue`: no venue is selected.
 * - `loading`: the config has not answered yet.
 * - `error`: it never answered, or answered with hours nobody can read (`source: "unreadable"`,
 *   which keeps its `state`).
 * - `ready`: a config is on hand. A refetch failing over it leaves this, with `refreshError`.
 */
export type AvailabilityRead =
  | {
      readonly load: "noVenue";
      readonly venueId: null;
      readonly state: null;
      readonly serviceDate: null;
      readonly loadError: null;
      readonly refreshError: null;
    }
  | {
      readonly load: "loading";
      readonly venueId: string;
      readonly state: null;
      readonly serviceDate: null;
      readonly loadError: null;
      readonly refreshError: null;
    }
  | {
      readonly load: "error";
      readonly venueId: string;
      readonly state: AvailabilityConfigState | null;
      readonly serviceDate: string | null;
      /** Why, as a sentence; `null` unless a request failed with no config on hand. */
      readonly loadError: string | null;
      readonly refreshError: string | null;
    }
  | {
      readonly load: "ready";
      readonly venueId: string;
      /** The config, its version and its source. */
      readonly state: AvailabilityConfigState;
      /** The service date now: past midnight on a night still running, it is that night. */
      readonly serviceDate: string;
      readonly loadError: null;
      /** Why the latest refetch of the config on hand failed; `null` while it has not. */
      readonly refreshError: string | null;
    };

interface AvailabilityReadInput {
  readonly venueId: string | null;
  readonly data: AvailabilityConfigState | null | undefined;
  readonly error: Error | null;
  /** The service date to give a config on hand. */
  readonly serviceDate: string;
  /** The caller's `t`, so a memoized read is worded again after a locale switch. */
  readonly t: TFunction;
}

const NOTHING = { state: null, serviceDate: null, loadError: null, refreshError: null } as const;

export function availabilityRead(input: AvailabilityReadInput): AvailabilityRead {
  const { venueId, data, error, serviceDate, t } = input;
  if (!venueId) return { load: "noVenue", venueId: null, ...NOTHING };
  const why = error ? describeApiError(error, t).detail : null;
  if (!data) {
    return why === null
      ? { load: "loading", venueId, ...NOTHING }
      : { load: "error", venueId, ...NOTHING, loadError: why };
  }
  const onHand = { venueId, state: data, serviceDate, loadError: null, refreshError: why };
  return data.source === "unreadable" ? { load: "error", ...onHand } : { load: "ready", ...onHand };
}

/** What a child route is given whatever the read says. */
interface AvailabilityShared {
  /** The venue's IANA time zone; empty when no venue is selected. */
  readonly timezone: string;
  /** Today's calendar date in the venue's time zone. */
  readonly today: string;
  /** False for a Host, and while the role is still being read. */
  readonly isManager: boolean;
  /** The role is still being read, so `isManager: false` does not yet mean a Host. */
  readonly rolePending: boolean;
  /** Refetches the config, after a refused save. */
  readonly refresh: () => void;
  /**
   * Shows the 10-second Undo for a save, under `title`. The layout owns the offer, so it still
   * works after the child that saved has unmounted.
   */
  readonly offerUndo: (title: string, saved: AvailabilityConfigSaveResult) => void;
  /**
   * Opens the Close dialog over the current view on `target`, with a push, so Back closes it. The
   * layout hosts the dialog (`?close=`). `onSaved` runs once that Close is saved (the calendar
   * clears its selection). A child with a draft asks its own discard guard first.
   */
  readonly openClose: (target: CloseTarget, opening?: CloseOpening) => void;
  /** Opens the Pause online booking dialog over the current view (`?pause=1`), with a push. */
  readonly openPause: () => void;
}

/** What every Availability child route is given (availability-hub architecture.md "Layout context"). */
export type AvailabilityScope = AvailabilityShared & AvailabilityRead;

/** What a child hands `openClose` beyond the target. */
export interface CloseOpening {
  readonly onSaved?: () => void;
}

/** The scope `AvailabilityLayout` provides, for a child route of `availability`. */
export function useAvailabilityScope(): AvailabilityScope {
  return useOutletContext<AvailabilityScope>();
}
