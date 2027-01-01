import { useTranslation } from "react-i18next";
import { useToast } from "@mattbutlerengineering/rialto";
import type { TableStatusChange } from "@mbe/api-client";
import { UNDO_TOAST_MS } from "./useAvailabilityUndo.js";
import { useStepTableStatusBack, useUpdateTableStatus } from "./useTables.js";

/**
 * Offers to take a table's status change back, and says whether it did (ADR-099). Clearing a booking's table
 * can be undone for as long as the booking is open, which seats the party again (#14683); any other
 * change goes back to the status before it.
 */
export function useTableStatusUndo(): (
  table: { id: string; name: string },
  /** What happened, as the toast says it. */
  message: string,
  change: Pick<TableStatusChange, "undo" | "stepBack">
) => boolean {
  const { t } = useTranslation();
  const { toast } = useToast();
  const updateTableStatus = useUpdateTableStatus();
  const stepTableStatusBack = useStepTableStatusBack();

  return ({ id: tableId, name: table }, message, { undo, stepBack }) => {
    const offer = (
      text: { title: string; description?: string; duration: number },
      takeBack: () => Promise<unknown>,
      result: { done: string; failed: string }
    ) => {
      const run = async () => {
        try {
          await takeBack();
          toast({ title: result.done });
        } catch {
          toast({
            title: t("tableClear.undoFailed", { table }),
            description: result.failed,
            variant: "error",
          });
        }
      };
      toast({ ...text, action: { label: t("tableClear.undo"), onClick: () => void run() } });
      return true;
    };

    if (undo) {
      return offer(
        {
          title: t("tableClear.cleared", { table }),
          description: t("tableClear.clearedDetail"),
          duration: undo.forMs,
        },
        () =>
          updateTableStatus.mutateAsync({
            tableId,
            status: "OCCUPIED",
            reservationId: undo.reservationId,
          }),
        {
          done: t("tableClear.undone", { table }),
          failed: t("tableClear.undoFailedDetail"),
        }
      );
    }
    if (!stepBack) return false;
    return offer(
      { title: message, duration: Math.min(UNDO_TOAST_MS, stepBack.forMs) },
      () => stepTableStatusBack.mutateAsync({ tableId, status: stepBack.status }),
      {
        done: t("tableClear.steppedBack", { table }),
        failed: t("tableClear.stepBackFailedDetail"),
      }
    );
  };
}
