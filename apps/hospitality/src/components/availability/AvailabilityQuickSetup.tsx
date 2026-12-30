import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { AvailabilityConfigSaveResult, AvailabilityConfigV2State } from "@mbe/types";
import { useAvailabilityUndo } from "../../hooks/useAvailabilityUndo.js";
import { useSaveAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { QuickSetupCard } from "./QuickSetupCard.js";
import { useWeekdaySummary } from "./ScheduleFormParts.js";
import { useDraftGuard } from "./use-draft-guard.js";
import { coveredDays, draftToChanges, type QuickSetupDraft } from "./quick-setup-draft.js";

export interface AvailabilityQuickSetupProps {
  readonly venueId: string;
  /** The empty V2 config the save is checked against (its `version` is the compare-and-set). */
  readonly state: AvailabilityConfigV2State;
  /** Whether hours are typed, or a save was refused, so the page keeps the card on screen. */
  readonly onUnsavedChange?: (unsaved: boolean) => void;
  readonly onSaved?: (title: string, saved: AvailabilityConfigSaveResult) => void;
}

/** Wires S1 to the V2 config API: save, toast, and failure handling. */
export function AvailabilityQuickSetup({
  venueId,
  state,
  onUnsavedChange,
  onSaved,
}: AvailabilityQuickSetupProps) {
  const { t } = useTranslation();
  const offerUndo = useAvailabilityUndo();
  const summarize = useWeekdaySummary();
  const saveV2 = useSaveAvailabilityConfigV2();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [openedVersion] = useState(state.version);
  const [toldOfConflict, setToldOfConflict] = useState(false);
  const guard = useDraftGuard({ dirty, title: t("availabilitySchedules.discard.title") });

  const onSave = async (draft: QuickSetupDraft) => {
    try {
      const saved = await saveV2.mutateAsync({
        venueId,
        body: {
          // A colleague's week is only replaced by a manager who was told it is there.
          expectedVersion:
            state.source === "empty" || toldOfConflict ? state.version : openedVersion,
          changes: draftToChanges(draft, state.config, () => crypto.randomUUID()),
        },
      });
      setErrorMessage(null);
      setDirty(false);
      onUnsavedChange?.(false);
      const title = t("availability.quickSetup.savedToast", {
        days: summarize(coveredDays(draft)),
      });
      if (onSaved) onSaved(title, saved);
      else offerUndo({ venueId, saved, title });
    } catch (error) {
      const code = (error as { problemDetails?: { code?: string } } | null)?.problemDetails?.code;
      if (code === "version-conflict") setToldOfConflict(true);
      onUnsavedChange?.(true);
      setErrorMessage(
        code === "version-conflict"
          ? t("availability.quickSetup.versionConflict")
          : describeApiError(error, t).detail
      );
    }
  };

  return (
    <>
      <QuickSetupCard
        onSave={onSave}
        errorMessage={errorMessage}
        onDirtyChange={(unsaved) => {
          setDirty(unsaved);
          onUnsavedChange?.(unsaved);
        }}
      />
      {guard.element}
    </>
  );
}
