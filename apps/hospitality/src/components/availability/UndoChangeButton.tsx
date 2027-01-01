import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, useToast } from "@mattbutlerengineering/rialto";
import { useRevertAvailabilityChange } from "../../hooks/useAvailability.js";
import { useAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
import { reportRevertFailure } from "./stranded-revert.js";
import styles from "./UndoChangeButton.module.css";

/**
 * Undo for one availability change. Show it to a Manager, on a change the server calls
 * `revertible`, with a `StrandedRevertDialog` on the page for the bookings a refusal names.
 */
export function UndoChangeButton({ venueId, changeId }: { venueId: string; changeId: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const revert = useRevertAvailabilityChange();
  const config = useAvailabilityConfigV2({ venueId });
  const [reverting, setReverting] = useState(false);
  const revertingRef = useRef(false);

  const undo = async () => {
    if (!config.data || revertingRef.current) return;
    revertingRef.current = true;
    setReverting(true);
    try {
      await revert.mutateAsync({ venueId, changeId, expectedVersion: config.data.version });
      toast({ title: t("availability.undo.done"), variant: "success", duration: 5000 });
    } catch (error) {
      reportRevertFailure(error, t, toast, venueId);
    } finally {
      revertingRef.current = false;
      setReverting(false);
    }
  };

  if (!config.data) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      // Not `disabled`: a disabled button drops focus, and the list a refusal opens would then
      // have nowhere to return it to.
      aria-disabled={reverting || undefined}
      className={reverting ? styles.reverting : undefined}
      onClick={() => void undo()}
    >
      {t("availability.history.revert")}
    </Button>
  );
}
