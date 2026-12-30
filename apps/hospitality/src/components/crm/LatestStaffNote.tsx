import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Stack, Text } from "@mattbutlerengineering/rialto";
import type { Guest } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { specialRequestsText } from "../../utils/reservation-display.js";
import styles from "./ProfileNotes.module.css";

/**
 * The newest dated note staff added to a guest, for the places a host acts on a booking; the
 * guest card lists them all. Renders nothing when there is none.
 */
export function LatestStaffNote({ notes }: { notes: Guest["staffNotes"] | null | undefined }) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const labelId = useId();
  const written = (notes ?? []).filter((note) => specialRequestsText(note.text) !== null);
  if (written.length === 0) return null;
  const latest = written.reduce((newest, note) =>
    Date.parse(note.createdAt) > Date.parse(newest.createdAt) ? note : newest
  );
  const date = fmt.formatInstant(latest.createdAt, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return (
    <Stack gap="2xs" role="group" aria-labelledby={labelId}>
      <Text id={labelId} variant="label" color="secondary">
        {written.length === 1
          ? t("crm.card.staffNoteOn", { date })
          : t("crm.card.latestStaffNote", { total: written.length, date })}
      </Text>
      <Text variant="body" as="div" dir="auto" className={styles.notes}>
        {latest.text}
      </Text>
    </Stack>
  );
}
