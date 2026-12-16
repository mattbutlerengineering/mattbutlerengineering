import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import type { Reservation, WaitlistEntry } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { NotifiedBadge } from "./NotifiedBadge.js";
import styles from "./HostStandPanel.module.css";

/** How far ahead the arrivals list looks. */
const ARRIVAL_WINDOW_MS = 90 * 60_000;

export interface HostStandPanelProps {
  waitlist: readonly WaitlistEntry[];
  reservations: readonly Reservation[];
  /** The page's minute clock; arrivals are the 90 minutes after it. */
  now: Date;
  /** Primary press on a waiting party arms a seat drag (it starts once the pointer moves). Omitted = rows are read-only. */
  onSeatDragStart?: (
    entry: WaitlistEntry,
    pointer: Pick<PointerEvent, "clientX" | "clientY" | "button">
  ) => void;
}

/** The docked, read-only lists beside the live floor plan: who is waiting, who is due next. */
export function HostStandPanel({
  waitlist,
  reservations,
  now,
  onSeatDragStart,
}: HostStandPanelProps) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();

  const waiting = waitlist
    .filter((entry) => entry.status === "waiting" || entry.status === "notified")
    .sort((a, b) => a.position - b.position);

  const from = now.getTime();
  const to = from + ARRIVAL_WINDOW_MS;
  const arrivals = reservations
    .filter((r) => r.status === "CONFIRMED" || r.status === "PENDING")
    .filter((r) => {
      const at = Date.parse(r.startTime);
      return at >= from && at <= to;
    })
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

  return (
    <section className={styles.panel} aria-label={t("hostStand.panel.label")}>
      <div className={styles.list}>
        <Text as="h2" variant="label" color="primary">
          {t("hostStand.panel.waitlistHeading")}
        </Text>
        <ul className={styles.rows} data-testid="host-stand-waitlist">
          {waiting.length === 0 && (
            <li className={styles.empty}>
              <Text color="secondary">{t("hostStand.panel.waitlistEmpty")}</Text>
            </li>
          )}
          {waiting.map((entry) => (
            <li
              key={entry.id}
              className={onSeatDragStart ? `${styles.row} ${styles.draggable}` : styles.row}
              data-seat-drag={onSeatDragStart ? "" : undefined}
              onPointerDown={
                onSeatDragStart ? (event) => onSeatDragStart(entry, event.nativeEvent) : undefined
              }
            >
              <Text className={styles.name} data-truncate>
                {entry.guestName}
              </Text>
              <Text color="secondary">
                {t("hostStand.panel.party", { count: entry.partySize })}
              </Text>
              {entry.status === "notified" && entry.notifiedAt ? (
                <NotifiedBadge notifiedAt={entry.notifiedAt} expiresAt={entry.expiresAt} />
              ) : (
                <Text color="secondary">
                  {entry.estimatedWaitMinutes === null
                    ? t("waitlist.row.waitUnavailable")
                    : t("waitlist.row.wait", { minutes: entry.estimatedWaitMinutes })}
                </Text>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className={styles.list}>
        <Text as="h2" variant="label" color="primary">
          {t("hostStand.panel.arrivalsHeading")}
        </Text>
        <ul className={styles.rows} data-testid="host-stand-arrivals">
          {arrivals.length === 0 && (
            <li className={styles.empty}>
              <Text color="secondary">{t("hostStand.panel.arrivalsEmpty")}</Text>
            </li>
          )}
          {arrivals.map((r) => (
            <li key={r.id} className={styles.row}>
              <Text className={styles.name} data-truncate>
                {r.guestName ?? t("hostStand.panel.unnamed")}
              </Text>
              <Text color="secondary">{t("hostStand.panel.party", { count: r.partySize })}</Text>
              <Text color="secondary">{fmt.formatTime(r.startTime)}</Text>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
