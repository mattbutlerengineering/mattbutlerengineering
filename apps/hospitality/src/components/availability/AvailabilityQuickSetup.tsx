import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { AvailabilityConfigSaveResult, AvailabilityConfigState } from "@mbe/types";
import { useAvailabilityUndo } from "../../hooks/useAvailabilityUndo.js";
import { refusalSentence, useAvailabilitySaver } from "./availability-saver.js";
import { LeaveGuard } from "./LeaveGuard.js";
import { QuickSetupCard } from "./QuickSetupCard.js";
import { useWeekdaySummary } from "./ScheduleFormParts.js";
import { coveredDays, draftToChanges, type QuickSetupDraft } from "./quick-setup-draft.js";

export interface AvailabilityQuickSetupProps {
  readonly venueId: string;
  /** The empty config the save is checked against (its `version` is the compare-and-set). */
  readonly state: AvailabilityConfigState;
  /** Refetch the config; used after a lost race so the retry carries the winning version. */
  readonly onStale: () => void;
  /**
   * The week was saved: the frame offers Undo under `title` and moves on (Regular hours returns
   * to the hub). Without it the card offers Undo itself.
   */
  readonly onSaved?: (title: string, saved: AvailabilityConfigSaveResult) => void;
}

/** Wires S1 to the config API: save, toast, and the three ways a save can fail. */
export function AvailabilityQuickSetup({ venueId, state, onSaved }: AvailabilityQuickSetupProps) {
  const { t } = useTranslation();
  const offerUndo = useAvailabilityUndo();
  // "Mon–Fri" or "every day", as the regular-week line above the calendar will read.
  const summarize = useWeekdaySummary();
  const saver = useAvailabilitySaver(venueId);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Hours typed but not saved: closing the tab or leaving the page asks first.
  const [dirty, setDirty] = useState(false);

  const onSave = async (draft: QuickSetupDraft) => {
    const result = await saver.save({
      changes: draftToChanges(draft, state.config, () => crypto.randomUUID()),
      baseVersion: state.version,
    });
    if (result.kind !== "saved") {
      setErrorMessage(
        result.kind === "version_conflict"
          ? t("availability.quickSetup.versionConflict")
          : refusalSentence(result, t)
      );
      return;
    }
    setErrorMessage(null);
    setDirty(false);
    // The union of the days any service runs, not just the shared days.
    const title = t("availability.quickSetup.savedToast", { days: summarize(coveredDays(draft)) });
    if (onSaved) onSaved(title, result.saved);
    else offerUndo({ venueId, saved: result.saved, title });
  };

  return (
    <>
      <QuickSetupCard onSave={onSave} errorMessage={errorMessage} onDirtyChange={setDirty} />
      <LeaveGuard active={dirty} date={null} title={t("availabilitySchedules.discard.title")} />
    </>
  );
}
