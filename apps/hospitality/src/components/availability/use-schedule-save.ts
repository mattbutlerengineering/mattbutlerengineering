import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type AvailabilityChangeSummary,
  type AvailabilityConfigChanges,
  type AvailabilityConfigSaveResult,
  type AvailabilityConfigState,
  type ConflictChangesSince,
  type ScopeConflictMode,
  type StrandedReservation,
} from "@mbe/types";
import { useAvailabilitySaver, type SaveRefusal } from "./availability-saver.js";

/** A lost race as the 409 told it, for the conflict dialog. */
export interface SaveConflict {
  /** The change that won; `null` when the server recorded none. */
  readonly winningChange: AvailabilityChangeSummary | null;
  readonly changesSince?: ConflictChangesSince;
  /** The version the 409 named; `null` from an older server. */
  readonly currentVersion: number | null;
}

/**
 * Saves one schedule-level change through the availability saver and turns a refusal into
 * messages the Schedules surfaces show in an `Alert`. A concurrent change is not merged here:
 * the Manager is told, and the saver reloads the config so the next try is against it.
 */
export function useScheduleSave(
  strandedKey:
    | "availabilitySchedules.stranded"
    | "availabilitySpecial.series.stranded"
    | "availabilitySpecial.rowStranded" = "availabilitySchedules.stranded"
) {
  const { t } = useTranslation();
  const saver = useAvailabilitySaver(undefined);
  const [failure, setFailure] = useState<readonly string[]>([]);
  // The bookings behind a stranded refusal, listed beneath its message.
  const [stranded, setStranded] = useState<readonly StrandedReservation[]>([]);
  // A lost race. The draft was built from a version that is gone, so a form that edits rows
  // must show what changed and get an answer before it saves again.
  const [conflict, setConflict] = useState<SaveConflict | null>(null);

  const clearFailure = () => {
    setFailure([]);
    setStranded([]);
  };

  const present = (refusal: SaveRefusal) => {
    switch (refusal.kind) {
      case "version_conflict":
        setConflict({
          winningChange: refusal.winningChange,
          currentVersion: refusal.currentVersion,
          ...(refusal.changesSince ? { changesSince: refusal.changesSince } : {}),
        });
        setFailure([t("availabilitySchedules.conflict")]);
        return;
      case "invalid":
        // The house sentence: issue messages are the server's words, never shown (ADR-057 rule 5).
        setFailure([t("apiError.validationError")]);
        return;
      case "stranded":
        setFailure([t(strandedKey, { count: refusal.reservations.length })]);
        setStranded(refusal.reservations);
        return;
      case "failed":
        setFailure([refusal.detail]);
        return;
    }
  };

  /** Resolves the save result (truthy) when the change was saved, `null` when it was refused. */
  const save = async (
    venueId: string,
    state: AvailabilityConfigState,
    changes: AvailabilityConfigChanges,
    scopeConflicts: ScopeConflictMode,
    /** The version the changes were built against, when that is not the latest `state`. */
    expectedVersion: number = state.version
  ): Promise<AvailabilityConfigSaveResult | null> => {
    clearFailure();
    const result = await saver.save({
      venueId,
      baseVersion: expectedVersion,
      changes,
      scopeConflicts,
    });
    if (result.kind === "saved") return result.saved;
    present(result);
    return null;
  };

  return {
    save,
    isPending: saver.isPending,
    failure,
    stranded,
    conflict,
    conflicted: conflict !== null,
    clearFailure,
    /** The Manager has answered the conflict; the next save is against the version they saw. */
    clearConflict: () => {
      setConflict(null);
      clearFailure();
    },
  };
}
