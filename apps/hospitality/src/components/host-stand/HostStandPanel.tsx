import { useTranslation } from "react-i18next";
import { Button, Text } from "@mattbutlerengineering/rialto";
import type { Reservation, Table, WaitlistEntry } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { canSeat } from "../../utils/seating.js";
import { SeatAtControl } from "./SeatAtControl.js";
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
  /** The active plan's tables: each waiting row's "Seat at…" control lists those that fit. Omitted = no control. */
  seatTables?: readonly Table[];
  /** A table was chosen from a row's "Seat at…" control. */
  onSeatAt?: (entry: WaitlistEntry, table: Table) => void;
  /** Space on a focused waiting row picks the party up for keyboard placement. */
  onPickUp?: (entry: WaitlistEntry) => void;
  /** The party currently picked up; its row gets a static outline. */
  heldEntryId?: string | null;
  /** Every venue table, to read an arrival's own table; with `onSeatArrival` it shows Seat on due arrivals. */
  venueTables?: readonly Table[];
  onSeatArrival?: (reservation: Reservation, table: Table) => void;
}

/** A pointer press inside the row's own controls is theirs, not the start of a seat drag. */
const OWN_CONTROL = "[data-seat-control]";

/** The docked, read-only lists beside the live floor plan: who is waiting, who is due next. */
export function HostStandPanel({
  waitlist,
  reservations,
  now,
  onSeatDragStart,
  seatTables,
  onSeatAt,
  onPickUp,
  heldEntryId,
  venueTables,
  onSeatArrival,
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
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the row is the keyboard pick-up target; Space picks the party up
            <li
              key={entry.id}
              className={[
                styles.row,
                onSeatDragStart ? styles.draggable : "",
                entry.id === heldEntryId ? styles.held : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-current={entry.id === heldEntryId ? "true" : undefined}
              data-testid={`host-stand-waitlist-row-${entry.id}`}
              data-seat-drag={onSeatDragStart ? "" : undefined}
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the row is the keyboard pick-up target
              tabIndex={onPickUp ? 0 : undefined}
              onKeyDown={
                onPickUp
                  ? (event) => {
                      if (event.target !== event.currentTarget || event.key !== " ") return;
                      event.preventDefault();
                      onPickUp(entry);
                    }
                  : undefined
              }
              onPointerDown={
                onSeatDragStart
                  ? (event) => {
                      if ((event.target as HTMLElement).closest(OWN_CONTROL)) return;
                      onSeatDragStart(entry, event.nativeEvent);
                    }
                  : undefined
              }
            >
              <Text className={styles.name} data-truncate>
                {entry.guestName}
              </Text>
              <Text color="secondary">
                {t("hostStand.panel.party", { count: entry.partySize })}
              </Text>
              <Text color="secondary">
                {entry.estimatedWaitMinutes === null
                  ? t("waitlist.row.waitUnavailable")
                  : t("waitlist.row.wait", { minutes: entry.estimatedWaitMinutes })}
              </Text>
              {seatTables && onSeatAt && (
                <div className={styles.control} data-seat-control="">
                  <SeatAtControl entry={entry} tables={seatTables} onChoose={onSeatAt} />
                </div>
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
          {arrivals.map((r) => {
            const table = venueTables?.find((candidate) => candidate.id === r.tableId);
            const label = table ? table.tableNumber || table.name : "";
            const showSeat = onSeatArrival && table && canSeat(r, table);
            return (
              <li key={r.id} className={styles.row}>
                <Text className={styles.name} data-truncate>
                  {r.guestName ?? t("hostStand.panel.unnamed")}
                </Text>
                <Text color="secondary">{t("hostStand.panel.party", { count: r.partySize })}</Text>
                <Text color="secondary">{fmt.formatTime(r.startTime)}</Text>
                {showSeat && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className={styles.control}
                    aria-label={t("hostStand.arrival.seatAria", {
                      name: r.guestName ?? t("hostStand.panel.unnamed"),
                      table: label,
                    })}
                    onClick={() => onSeatArrival(r, table)}
                  >
                    {t("hostStand.arrival.seat")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
