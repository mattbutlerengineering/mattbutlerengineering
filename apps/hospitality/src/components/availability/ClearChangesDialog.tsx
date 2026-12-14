import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, ConfirmDialog, Dialog } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";
import { useAvailabilityUndo } from "../../hooks/useAvailabilityUndo.js";
import { refusalSentence, useAvailabilitySaver } from "./availability-saver.js";
import { buildClearChanges, ownSingleDateRules } from "./selection-actions.js";

export interface ClearChangesDialogProps {
  readonly open: boolean;
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  readonly dates: readonly string[];
  readonly onClose: () => void;
  /** The change was saved; the caller drops the selection. */
  readonly onFinished: () => void;
}

/**
 * Clear changes (ux.md F-MS): the selected dates drop their own hours changes and follow their
 * schedule again. Asks first, then offers Undo. A refusal replaces the question with an error
 * Alert in a dialog of its own, so it can be re-read until closed (ADR-057), not a toast.
 */
export function ClearChangesDialog(props: ClearChangesDialogProps) {
  const { open, venueId, state, dates, onClose, onFinished } = props;
  const { t } = useTranslation();
  const [refusal, setRefusal] = useState<string | null>(null);
  const offerUndo = useAvailabilityUndo();
  const saver = useAvailabilitySaver(venueId, {
    offerUndo: (title, saved) => offerUndo({ venueId, saved, title }),
  });

  // Only dates with an own change of theirs are touched; say that number, not the selection's.
  const changing = new Set(ownSingleDateRules(state.config, dates).map((r) => r.startsOn)).size;

  const confirm = async () => {
    const result = await saver.save({
      changes: buildClearChanges(state.config, dates),
      baseVersion: state.version,
      scopeConflicts: "replace",
      undoTitle: t("availability.selection.clearDialog.saved", { count: changing }),
    });
    if (result.kind === "saved") {
      onFinished();
      return;
    }
    setRefusal(refusalSentence(result, t));
  };

  const closeRefusal = () => {
    setRefusal(null);
    onClose();
  };

  if (refusal !== null) {
    return (
      <Dialog
        open={open}
        onClose={closeRefusal}
        title={t("availability.selection.clearDialog.failedTitle")}
        footer={
          <Button variant="secondary" onClick={closeRefusal}>
            {t("availability.selection.clearDialog.failedClose")}
          </Button>
        }
      >
        <Alert variant="error" title={t("alertTitle.saveFailed")}>
          {refusal}
        </Alert>
      </Dialog>
    );
  }

  return (
    <ConfirmDialog
      open={open}
      variant="destructive"
      title={t("availability.selection.clearDialog.title", { count: changing })}
      description={t("availability.selection.clearDialog.description")}
      confirmLabel={t("availability.selection.clearDialog.confirm")}
      cancelLabel={t("availability.selection.clearDialog.keep")}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}
