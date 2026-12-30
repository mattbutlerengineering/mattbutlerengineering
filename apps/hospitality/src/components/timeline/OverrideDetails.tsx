import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Stack, Text } from "@mattbutlerengineering/rialto";
import { specialRequestsText } from "../../utils/reservation-display.js";
import styles from "./SpecialRequestsTicket.module.css";

/** Why staff booked past one of the venue's limits. Nothing for an ordinary booking. */
export function OverrideDetails({ reason }: { reason: string | null | undefined }) {
  const { t } = useTranslation();
  const labelId = useId();
  const text = specialRequestsText(reason);
  if (text === null) return null;

  return (
    <Stack gap="2xs" role="group" aria-labelledby={labelId}>
      <Text id={labelId} variant="label" color="secondary">
        {t("timeline.details.override")}
      </Text>
      <Text variant="body" as="div" dir="auto" className={styles.notesValue}>
        {text}
      </Text>
    </Stack>
  );
}
