import { useTranslation } from "react-i18next";
import { useState } from "react";
import type { TimeSlot } from "@mbe/types";
import { Button } from "@mattbutlerengineering/rialto";
import styles from "./golden-hour.module.css";
export function clock(time: string, timeZone?: string) {
  return new Intl.DateTimeFormat(undefined, { timeZone, timeStyle: "short" }).format(
    new Date(time)
  );
}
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
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const matches = slots.filter(
    (s) => s.experience && (!by || local.format(new Date(s.experience.end)) <= by)
  );
  return (
    <section className={styles.panel} aria-label={t("goldenHour.title")}>
      <strong>{t("goldenHour.title")}</strong>
      <div className={styles.row}>
        <label>
          {t("goldenHour.by")}
          <input type="time" value={by} onChange={(e) => setBy(e.target.value)} />
        </label>
      </div>
      {matches.length === 0 && <p>{t("goldenHour.none")}</p>}
      {matches.map(
        (slot) =>
          slot.experience && (
            <div key={slot.experience.id + slot.time} className={styles.row}>
              <strong>
                {slot.experience.name} · {clock(slot.time, timeZone)}
              </strong>
              <Button type="button" disabled={busy} onClick={() => select(slot)}>
                {t("goldenHour.accept", { time: clock(slot.experience.end, timeZone) })}
              </Button>
            </div>
          )
      )}
    </section>
  );
}
