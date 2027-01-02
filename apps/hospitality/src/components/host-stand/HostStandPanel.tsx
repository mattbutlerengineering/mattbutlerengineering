import { useTranslation } from "react-i18next";
import { useMemo, type KeyboardEvent } from "react";
import { Button, EmptyState, Text } from "@mattbutlerengineering/rialto";
import type { TableStatus, Reservation, Table, TableCombination, WaitlistEntry } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { canSeat } from "../../utils/seating.js";
import { seatedReservationIds } from "../../utils/seated.js";
import { NotifiedBadge } from "./NotifiedBadge.js";
import { SeatAtControl } from "./SeatAtControl.js";
import type { SeatingPlace } from "../../utils/seating.js";
import styles from "./HostStandPanel.module.css";

/** How far ahead the arrivals list looks. */
export const ARRIVAL_WINDOW_MS = 90 * 60_000;
/** How long a party that has not been seated stays listed after its start, as guests may run late. */
const LATE_WINDOW_MS = 45 * 60_000;

/** One array for every render, so the arrivals list is not rebuilt each time. */
const NO_TABLES: readonly Table[] = [];

export interface HostStandPanelProps {
  /** Undefined while not known: the read failed. */
  waitlist: readonly WaitlistEntry[] | undefined;
  /** Undefined while not known: the read failed. */
  reservations: readonly Reservation[] | undefined;
  /** The page's minute clock; arrivals are the 90 minutes after it, and late parties. */
  now: Date;
  /** Primary press on a waiting party arms a seat drag (it starts once the pointer moves). Omitted = rows are read-only. */
  onSeatDragStart?: (
    entry: WaitlistEntry,
    pointer: Pick<PointerEvent, "clientX" | "clientY" | "button">
  ) => void;
  /** The active plan's tables: what "Seat at…" lists and what an arrival's Seat checks. */
  tables?: readonly Table[];
  /** "Seat at…" on a waiting row chose a table. Omitted = no control. */
  onSeatAt?: (entry: WaitlistEntry, place: SeatingPlace) => void;
  combinations?: readonly TableCombination[];
  /** Space on a focused waiting row picks the party up. */
  onPickUp?: (entry: WaitlistEntry) => void;
  /** The party currently picked up; its row is outlined. */
  pickedEntryId?: string;
  /** The party whose suggested tables are highlighted on the floor plan. */
  selectedPartyId?: string;
  /** Host clicked a waiting or arriving party to view suggested tables for it. */
  onSelectParty?: (party: { kind: "waitlist" | "arrival"; id: string }) => void;
  /** Seat on an arrival row (shown only when its table can take a party). Omitted = no action. */
  onSeatArrival?: (reservation: Reservation, table: Table | undefined) => void;
}

/** Why an arrival at a table in this status has no Seat button. */
const NO_SEAT_REASON = {
  AVAILABLE: "hostStand.arrival.tableNotReady",
  OCCUPIED: "hostStand.arrival.tableTaken",
  DIRTY: "hostStand.arrival.tableNotReady",
  READY: "hostStand.arrival.tableToMark",
} as const satisfies Record<TableStatus, string>;

/** The docked, read-only lists beside the live floor plan: who is waiting, who is due next. */
export function HostStandPanel({
  waitlist,
  reservations,
  now,
  onSeatDragStart,
  tables = NO_TABLES,
  onSeatAt,
  combinations,
  onPickUp,
  pickedEntryId,
  selectedPartyId,
  onSelectParty,
  onSeatArrival,
}: HostStandPanelProps) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();

  const waiting = useMemo(
    () =>
      (waitlist ?? [])
        .filter((entry) => entry.status === "waiting" || entry.status === "notified")
        .sort((a, b) => a.position - b.position),
    [waitlist]
  );

  const from = now.getTime();
  const to = from + ARRIVAL_WINDOW_MS;
  const arrivals = useMemo(() => {
    const seated = seatedReservationIds(reservations ?? [], tables, new Date(from));
    return (reservations ?? [])
      .filter((r) => r.status === "CONFIRMED" || r.status === "PENDING")
      .filter((r) => {
        const at = Date.parse(r.startTime);
        if (at > to || at < from - LATE_WINDOW_MS) return false;
        // They came and have left (#14361).
        if (r.leftTableIds?.length) return false;
        if (!seated.has(r.id)) return true;
        // The table history names them (#14427).
        if (r.seatedTableIds?.length) return false;
        // An occupied table belongs to the booking that starts nearest to when it was taken.
        const table = tables.find((candidate) => candidate.id === r.tableId);
        const takenAt = Date.parse(table?.updatedAt ?? r.startTime);
        return (reservations ?? []).some(
          (before) =>
            (before.status === "CONFIRMED" || before.status === "COMPLETED") &&
            (before.tableId === r.tableId || before.combinedTableIds?.includes(r.tableId)) &&
            Date.parse(before.startTime) < at &&
            Math.abs(takenAt - Date.parse(before.startTime)) < Math.abs(takenAt - at)
        );
      })
      .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  }, [reservations, tables, from, to]);

  const handleRowKey = (event: KeyboardEvent<HTMLElement>, entry: WaitlistEntry) => {
    // Only the row itself: Space on the menu inside it belongs to the menu.
    if (event.target !== event.currentTarget) return;
    if (event.key === " " && onPickUp) {
      event.preventDefault();
      onPickUp(entry);
    } else if (event.key === "Enter" && onSelectParty) {
      event.preventDefault();
      onSelectParty({ kind: "waitlist", id: entry.id });
    }
  };

  const handleArrivalKey = (event: KeyboardEvent<HTMLElement>, reservation: Reservation) => {
    if (event.target !== event.currentTarget || !onSelectParty) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelectParty({ kind: "arrival", id: reservation.id });
    }
  };

  return (
    <section className={styles.panel} aria-label={t("hostStand.panel.label")}>
      <div className={styles.list}>
        <Text as="h2" variant="label" color="primary">
          {t("hostStand.panel.waitlistHeading")}
        </Text>
        <ul className={styles.rows} data-testid="host-stand-waitlist">
          {waiting.length === 0 && (
            <li className={styles.empty}>
              <EmptyState
                illustration="waitlist"
                size="sm"
                heading={t(waitlist ? "hostStand.panel.waitlistEmpty" : "waitlist.loadFailed")}
                description={t("waitlist.empty.description")}
              />
            </li>
          )}
          {waiting.map((entry) => (
            // The li stays a plain list item (a ul may only hold implicit listitems, #12450); the
            // row inside is the keyboard pick-up target (Space), so it is a focus stop with a name.
            <li key={entry.id}>
              <div
                role={onPickUp ? "group" : undefined}
                tabIndex={onPickUp ? 0 : undefined}
                aria-label={
                  onPickUp
                    ? t("hostStand.pickUp.rowLabel", {
                        name: entry.guestName,
                        size: entry.partySize,
                      })
                    : undefined
                }
                data-testid={`waitlist-row-${entry.id}`}
                data-picked={entry.id === pickedEntryId ? "" : undefined}
                data-selected={entry.id === selectedPartyId ? "" : undefined}
                onKeyDown={(event) => handleRowKey(event, entry)}
                onClick={
                  onSelectParty
                    ? () => onSelectParty({ kind: "waitlist", id: entry.id })
                    : undefined
                }
                className={[
                  styles.row,
                  onSeatDragStart ? styles.draggable : "",
                  onPickUp ? styles.focusable : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-seat-drag={onSeatDragStart ? "" : undefined}
                onPointerDown={
                  onSeatDragStart ? (event) => onSeatDragStart(entry, event.nativeEvent) : undefined
                }
              >
                <Text className={styles.name}>{entry.guestName}</Text>
                <Text color="secondary">
                  {t("hostStand.panel.party", { count: entry.partySize })}
                </Text>
                {entry.status === "notified" ? (
                  <NotifiedBadge entry={entry} />
                ) : (
                  <Text color="secondary">
                    {entry.estimatedWaitMinutes === null
                      ? t("waitlist.row.waitUnavailable")
                      : t("waitlist.row.wait", { minutes: entry.estimatedWaitMinutes })}
                  </Text>
                )}
                {onSeatAt && (
                  <div className={styles.action} onPointerDown={(event) => event.stopPropagation()}>
                    <SeatAtControl
                      entry={entry}
                      tables={tables}
                      combinations={combinations}
                      onChoose={onSeatAt}
                    />
                  </div>
                )}
              </div>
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
              <EmptyState
                illustration="host-stand"
                size="sm"
                heading={t(
                  reservations ? "hostStand.panel.arrivalsEmpty" : "reservations.loadFailed"
                )}
                description={t("home.reservations.emptyDescription")}
              />
            </li>
          )}
          {arrivals.map((r) => {
            const table = tables.find((candidate) => candidate.id === r.tableId);
            const name = r.guestName ?? t("hostStand.panel.unnamed");
            return (
              <li key={r.id}>
                <div
                  role={onSelectParty ? "group" : undefined}
                  tabIndex={onSelectParty ? 0 : undefined}
                  className={[styles.row, onSelectParty ? styles.focusable : ""]
                    .filter(Boolean)
                    .join(" ")}
                  data-selected={r.id === selectedPartyId ? "" : undefined}
                  onKeyDown={onSelectParty ? (event) => handleArrivalKey(event, r) : undefined}
                  onClick={
                    onSelectParty ? () => onSelectParty({ kind: "arrival", id: r.id }) : undefined
                  }
                >
                  <Text className={styles.name}>{name}</Text>
                  <Text color="secondary">
                    {t("hostStand.panel.party", { count: r.partySize })}
                  </Text>
                  <Text color="secondary">{fmt.formatTime(r.startTime)}</Text>
                  {onSeatArrival && table && canSeat(r, table) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className={styles.action}
                      aria-label={t("hostStand.arrival.seatLabel", { name, size: r.partySize })}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSeatArrival(r, table);
                      }}
                    >
                      {t("hostStand.arrival.seat")}
                    </Button>
                  )}
                  {onSeatArrival && table && !canSeat(r, table) && (
                    <Text variant="caption" color="secondary" className={styles.reason}>
                      {t(NO_SEAT_REASON[table.status], { table: table.tableNumber || table.name })}
                    </Text>
                  )}
                  {/* With no tables loaded, nothing is known about where theirs is. */}
                  {onSeatArrival && !table && tables.length > 0 && (
                    <Text variant="caption" color="secondary" className={styles.reason}>
                      {t("hostStand.arrival.otherPlan")}
                    </Text>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
