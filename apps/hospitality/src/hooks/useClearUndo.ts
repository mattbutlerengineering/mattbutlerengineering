import { useTranslation } from "react-i18next";
import { useToast } from "@mattbutlerengineering/rialto";
import type { TableStatusChange } from "@mbe/api-client";
import { useUpdateTableStatus } from "./useTables.js";

/**
 * Offers to take back a table cleared by mistake, for as long as its booking is still open
 * (#14683). Undoing seats the party at the table again.
 */
export function useClearUndo(): (
  tableId: string,
  table: string,
  undo: NonNullable<TableStatusChange["undo"]>
) => void {
  const { t } = useTranslation();
  const { toast } = useToast();
  const updateTableStatus = useUpdateTableStatus();

  return (tableId, table, { reservationId, forMs }) => {
    const putBack = async () => {
      try {
        await updateTableStatus.mutateAsync({ tableId, status: "OCCUPIED", reservationId });
        toast({ title: t("tableClear.undone", { table }) });
      } catch {
        toast({
          title: t("tableClear.undoFailed", { table }),
          description: t("tableClear.undoFailedDetail"),
          variant: "error",
        });
      }
    };

    toast({
      title: t("tableClear.cleared", { table }),
      description: t("tableClear.clearedDetail"),
      duration: forMs,
      action: { label: t("tableClear.undo"), onClick: () => void putBack() },
    });
  };
}
