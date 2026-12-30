import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Stack, Text } from "@mattbutlerengineering/rialto";
import { specialRequestsText } from "../../utils/reservation-display.js";
import styles from "./ProfileNotes.module.css";

/**
 * The Notes box of a guest's profile, where staff write preferences and allergies in their own
 * words. Renders nothing when it is blank.
 */
export function ProfileNotes({ notes }: { notes: string | null | undefined }) {
  const { t } = useTranslation();
  const labelId = useId();
  const text = specialRequestsText(notes);
  if (text === null) return null;
  return (
    <Stack gap="2xs" role="group" aria-labelledby={labelId}>
      <Text id={labelId} variant="label" color="secondary">
        {t("crm.card.profileNotes")}
      </Text>
      <Text variant="body" as="div" dir="auto" className={styles.notes}>
        {text}
      </Text>
    </Stack>
  );
}
