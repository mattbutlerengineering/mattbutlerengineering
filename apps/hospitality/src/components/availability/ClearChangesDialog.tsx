import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, ConfirmDialog, Dialog } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State } from "@mbe/types";
import { useAvailabilityUndo } from "../../hooks/useAvailabilityUndo.js";
import { useSaveAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
import { describeApiError } from "../../lib/describe-api-error.js";

export interface ClearChangesDialogProps {
  readonly open: boolean;
  readonly venueId: string;
  readonly state: AvailabilityConfigV2State;
  readonly dates: readonly string[];
  readonly onClose: () => void;
  /** The change was saved; the caller drops the selection. */
  readonly onFinished: () => void;
}

/** Finds live single-date `DateException`s whose date is in `dates`. */
export function singleDateExceptionsFor(
  config: AvailabilityConfigV2State["config"],
  dates: readonly string[]
) {
  const picked = new Set(dates);
  return config.dateExceptions.filter(
    (ex) => !ex.deletedAt && ex.startsOn === ex.endsOn && picked.has(ex.startsOn)
  );
}

/**
 * Clear changes: selected dates drop their own single-date exceptions and follow their schedule
 * again. Asks first, then offers Undo.
 */
export function ClearChangesDialog(props: ClearChangesDialogProps) {
  const { open, venueId, state, dates, onClose, onFinished } = props;
  const { t } = useTranslation();
  const [refusal, setRefusal] = useState<string | null>(null);
  const confirmingRef = useRef(false);
  const offerUndo = useAvailabilityUndo();
  const saveV2 = useSaveAvailabilityConfigV2();

  const matching = singleDateExceptionsFor(state.config, dates);
  const changing = new Set(matching.map((ex) => ex.startsOn)).size;

  const confirm = async () => {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    try {
      const saved = await saveV2.mutateAsync({
        venueId,
        body: {
          expectedVersion: state.version,
          changes: {
            upsert: {},
            remove: { dateExceptions: matching.map((ex) => ex.id) },
          },
        },
      });
      offerUndo({
        venueId,
        saved,
        title: t("availability.selection.clearDialog.saved", { count: changing }),
      });
      onFinished();
    } catch (error) {
      setRefusal(describeApiError(error, t).detail);
    } finally {
      confirmingRef.current = false;
    }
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
      isPending={saveV2.isPending}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}
