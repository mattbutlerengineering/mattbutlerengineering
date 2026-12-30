import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Stack, Text } from "@mattbutlerengineering/rialto";
import type { Reservation } from "@mbe/types";
import { cancellationParts, cancellationReasonText } from "../../utils/cancellation-words.js";
import styles from "./SpecialRequestsTicket.module.css";

/** Why a cancelled booking was cancelled, and the note left with it. Nothing when neither is known. */
export function CancellationDetails({
  reservation,
}: {
  reservation: Pick<Reservation, "status" | "cancellationReason" | "cancellationNote">;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const { reason, note } = cancellationParts(reservation);
  if (reason === null && note === null) return null;

  return (
    <Stack gap="2xs" role="group" aria-labelledby={labelId}>
      <Text id={labelId} variant="label" color="secondary">
        {t("timeline.details.cancellation")}
      </Text>
      {reason !== null && (
        <Text variant="body" as="div" dir="auto">
          {cancellationReasonText(t, reason)}
        </Text>
      )}
      {note !== null && (
        <Text variant="body" as="div" dir="auto" className={styles.notesValue}>
          {note}
        </Text>
      )}
    </Stack>
  );
}
