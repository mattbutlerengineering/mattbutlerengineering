import { useTranslation } from "react-i18next";
import { useState } from "react";
import type { TimeSlot } from "@mbe/types";
import { Button, Input, Text } from "@mattbutlerengineering/rialto";
import styles from "./golden-hour.module.css";
import { minutesOfDayIn } from "../../utils/service-day.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
export function ExperiencePicker({
  slots,
  timeZone,
  select,
  busy,
}: {
  slots: TimeSlot[];
  timeZone?: string;
  select: (slot: TimeSlot) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [by, setBy] = useState("");
  const { formatTime } = useVenueFormat({ ianaTimezone: timeZone ?? "", currencyCode: "USD" });
  const deadline = Number(by.slice(0, 2)) * 60 + Number(by.slice(3));
  const matches = slots.filter(
    (s) => s.experience && (!by || minutesOfDayIn(new Date(s.experience.end), timeZone) <= deadline)
  );
  return (
    <section className={styles.panel} aria-label={t("goldenHour.title")}>
      <Text variant="label">{t("goldenHour.title")}</Text>
      <div className={styles.row}>
        <Input
          type="time"
          label={t("goldenHour.by")}
          value={by}
          onChange={(e) => setBy(e.target.value)}
        />
      </div>
      {matches.length === 0 && <Text>{t("goldenHour.none")}</Text>}
      {matches.map(
        (slot) =>
          slot.experience && (
            <div key={slot.experience.id + slot.time} className={styles.row}>
              <Text variant="label">
                {slot.experience.name} · {formatTime(slot.time)}
              </Text>
              <Button type="button" disabled={busy} onClick={() => select(slot)}>
                {t("goldenHour.accept", { time: formatTime(slot.experience.end) })}
              </Button>
            </div>
          )
      )}
    </section>
  );
}
