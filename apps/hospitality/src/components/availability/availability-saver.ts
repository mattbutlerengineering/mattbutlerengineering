import { useState } from "react";
import type { TFunction } from "i18next";
import {
  type AvailabilityChangeSummary,
  type AvailabilityConfigChanges,
  type AvailabilityConfigSaveResult,
  type AvailabilityConfigState,
  type ConflictChangesSince,
  type ScopeConflictMode,
  type StrandedReservation,
} from "@mbe/types";
import { useSaveAvailabilityConfig } from "../../hooks/useAvailability.js";
import { useRefreshAvailability } from "../../hooks/useRefreshAvailability.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { availabilityProblemOf } from "./conflict-problem.js";

/** Why a config save did not land, as the surfaces that word it need it. */
export type SaveRefusal =
  | {
      readonly kind: "version_conflict";
      /** The change that won; `null` when the server recorded none. */
      readonly winningChange: AvailabilityChangeSummary | null;
      /** The version the 409 reported, which Overwrite goes against; `null` from an older server. */
      readonly currentVersion: number | null;
      readonly changesSince?: ConflictChangesSince;
    }
  | {
      readonly kind: "invalid";
      readonly issues: readonly { path: string; code: string; message: string }[];
    }
  | { readonly kind: "stranded"; readonly reservations: readonly StrandedReservation[] }
  /** Not found, 403, network, 5xx: nothing to review, only a sentence to show. */
  | { readonly kind: "failed"; readonly detail: string };

export type SaveResult =
  { readonly kind: "saved"; readonly saved: AvailabilityConfigSaveResult } | SaveRefusal;

export interface SaveRequest {
  readonly changes: AvailabilityConfigChanges;
  /** The version the changes were built on. */
  readonly baseVersion: number;
  /** The wire default is `keep`. */
  readonly scopeConflicts?: ScopeConflictMode;
  /** Omitted: no Undo is offered. */
  readonly undoTitle?: string;
  /** For a caller that learns its venue per call; wins over the one the hook was given. */
  readonly venueId?: string;
}

/** The one classifier for a config-save error. */
export function saveRefusalOf(error: unknown): SaveRefusal {
  const problem = availabilityProblemOf(error);
  if (problem?.code === "version-conflict") {
    return {
      kind: "version_conflict",
      winningChange: problem.winningChange ?? null,
      currentVersion: problem.currentVersion ?? null,
      ...(problem.changesSince ? { changesSince: problem.changesSince } : {}),
    };
  }
  if (problem?.code === "invalid-config" && problem.issues?.length) {
    return { kind: "invalid", issues: problem.issues };
  }
  if (problem?.code === "stranded-bookings") {
    return { kind: "stranded", reservations: problem.reservations ?? [] };
  }
  return { kind: "failed", detail: describeApiError(error).detail };
}

/** The default sentence for a refusal, for surfaces with no wording of their own. */
export function refusalSentence(refusal: SaveRefusal, t: TFunction): string {
  switch (refusal.kind) {
    case "version_conflict":
      return t("availabilitySchedules.conflict");
    case "invalid":
      // ADR-057 rule 5: error copy never shows a server reason, so the issues stay out of the UI.
      return describeApiError({ category: "validationError", problemDetails: {} }, t).detail;
    case "stranded":
      return t("availabilitySchedules.stranded", { count: refusal.reservations.length });
    case "failed":
      return refusal.detail;
  }
}

/**
 * Saves a config change and says what came of it. Owns the call (own-save tracking rides on the
 * mutation), the classification, the reload after a lost race (and only then) and the Undo offer.
 * Failure wording and layout stay with the caller.
 */
export function useAvailabilitySaver(
  venueId: string | undefined,
  opts?: {
    /** Injected here so an Undo can outlive the child that saved. */
    readonly offerUndo?: (title: string, saved: AvailabilityConfigSaveResult) => void;
  }
) {
  const { mutateAsync, isPending } = useSaveAvailabilityConfig();
  const refresh = useRefreshAvailability();

  const save = async (req: SaveRequest): Promise<SaveResult> => {
    try {
      const target = req.venueId ?? venueId;
      if (target === undefined) throw new Error("useAvailabilitySaver: no venue to save against");
      const saved = await mutateAsync({
        venueId: target,
        body: {
          expectedVersion: req.baseVersion,
          changes: req.changes,
          ...(req.scopeConflicts ? { scopeConflicts: req.scopeConflicts } : {}),
        },
      });
      if (req.undoTitle !== undefined) opts?.offerUndo?.(req.undoTitle, saved);
      return { kind: "saved", saved };
    } catch (error) {
      const refusal = saveRefusalOf(error);
      if (refusal.kind === "version_conflict") refresh();
      return refusal;
    }
  };

  return { save, isPending };
}

/**
 * The state a draft was built on. Following re-pins on each reload (a draft with nothing to lose);
 * without `follow` the base is fixed until `rebase`.
 */
export function usePinnedState(state: AvailabilityConfigState, follow: boolean) {
  const [pinned, setPinned] = useState(state);
  // Following re-pins during render, so the base the draft froze is the last one it followed.
  if (follow && pinned !== state) setPinned(state);
  return { base: follow ? state : pinned, rebase: () => setPinned(state) };
}

/**
 * The winning version has loaded once state reaches the version the 409 named; an older server
 * names none, so any newer version than the base will do.
 */
export function winnerLoaded(
  state: AvailabilityConfigState,
  base: AvailabilityConfigState,
  currentVersion: number | null
): boolean {
  return currentVersion !== null ? state.version >= currentVersion : state.version > base.version;
}

type Conflict = Extract<SaveRefusal, { kind: "version_conflict" }>;

/**
 * For a draft that reviews a lost race: remembers the state the draft was built on, holds the
 * conflict, and saves against that base. `follow` keeps the base on each reload (a draft with
 * nothing to lose); without it the base is fixed until `settle`. Settling only rebases: the
 * caller resets its own draft state.
 */
export function usePinnedBase(
  saver: ReturnType<typeof useAvailabilitySaver>,
  input: { readonly state: AvailabilityConfigState; readonly follow: boolean }
) {
  const { state, follow } = input;
  const { base, rebase } = usePinnedState(state, follow);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const latestLoaded = conflict !== null && winnerLoaded(state, base, conflict.currentVersion);

  const save = async (
    req: Omit<SaveRequest, "baseVersion">,
    o?: { readonly overwrite?: boolean }
  ): Promise<SaveResult> => {
    const overwriting = o?.overwrite === true;
    if (overwriting && conflict?.currentVersion == null) {
      return { kind: "failed", detail: "There is no newer version to overwrite." };
    }
    const baseVersion = overwriting ? conflict!.currentVersion! : base.version;
    const result = await saver.save({ ...req, baseVersion });
    if (result.kind === "version_conflict") setConflict(result);
    else if (result.kind === "saved") setConflict(null);
    return result;
  };

  return {
    base,
    conflict,
    latestLoaded,
    save,
    /** Closes the review and keeps the base: the next save is checked against it again. */
    dismiss: () => setConflict(null),
    settle: () => {
      rebase();
      setConflict(null);
    },
  };
}
