import { useTranslation } from "react-i18next";
import { Alert, Button, Divider, Drawer, Stack, Text } from "@mattbutlerengineering/rialto";
import type { Reservation, Table, TableStatus } from "@mbe/types";
import { GuestAllergies } from "../crm/GuestAllergies.js";
import { BookingWishes } from "../timeline/BookingWishes.js";
import { TableStatusBadge } from "../TableStatusBadge.js";
import { specialRequestsText } from "../../utils/reservation-display.js";
import styles from "./TableActionDrawer.module.css";

export interface TableActionDrawerProps {
  readonly table: Table;
  readonly sectionName?: string | null;
  readonly reservation: Reservation | null;
  /** The status being saved, so only the action that was pressed shows as busy. */
  readonly updatingTo: TableStatus | null;
  readonly error?: string | null;
  readonly formatTime: (iso: string) => string;
  readonly onStatusChange: (table: Table, targetStatus: TableStatus) => Promise<void>;
  /** Seats the guest shown; absent when they are not due, or cannot be seated here. */
  readonly onSeatGuest?: () => void;
  readonly onClose: () => void;
}

interface StatusAction {
  readonly to: TableStatus;
  readonly label: "seatWalkIn" | "markDirty" | "markAvailable" | "markReady";
}

/** What staff can do next from each status, the usual step first. */
const STATUS_ACTIONS: Partial<Record<TableStatus, readonly StatusAction[]>> = {
  AVAILABLE: [{ to: "OCCUPIED", label: "seatWalkIn" }],
  OCCUPIED: [{ to: "DIRTY", label: "markDirty" }],
  DIRTY: [
    { to: "AVAILABLE", label: "markAvailable" },
    { to: "READY", label: "markReady" },
  ],
  READY: [{ to: "AVAILABLE", label: "markAvailable" }],
};

function labelFor(table: Table): string {
  return table.tableNumber || table.name;
}

/**
 * Interactive table details & 1-tap status cycling drawer on the Host Stand (#12874).
 * Shows the table's capacity, section, current status, seated/assigned party details
 * (including special requests/allergies), and legal status transitions.
 */
export function TableActionDrawer({
  table,
  sectionName,
  reservation,
  updatingTo,
  error,
  formatTime,
  onStatusChange,
  onSeatGuest,
  onClose,
}: TableActionDrawerProps) {
  const { t } = useTranslation();
  const label = labelFor(table);
  const notes = reservation ? specialRequestsText(reservation.notes) : null;

  return (
    <Drawer
      open
      onClose={onClose}
      title={t("hostStand.tableDrawer.title", { table: label })}
      footer={
        <div className={styles.footer}>
          <Button variant="ghost" onClick={onClose}>
            {t("hostStand.tableDrawer.close")}
          </Button>
        </div>
      }
    >
      <Stack gap="lg" className={styles.content} data-testid="table-action-drawer">
        <div className={styles.metaRow}>
          <Stack gap="xs">
            <Text variant="body" color="secondary">
              {t("hostStand.tableDrawer.capacity", { count: table.capacity })}
            </Text>
            {sectionName ? (
              <Text variant="caption" color="secondary">
                {sectionName}
              </Text>
            ) : null}
          </Stack>
          <TableStatusBadge status={table.status} />
        </div>

        {error ? (
          <Alert variant="error" title={t("hostStand.tableDrawer.updateFailedTitle")}>
            {error}
          </Alert>
        ) : null}

        <Divider spacing="compact" />

        {reservation ? (
          <Stack gap="sm" data-testid="table-drawer-reservation">
            <Text as="h3" variant="label" color="primary">
              {t("hostStand.tableDrawer.partyHeading")}
            </Text>
            <div className={styles.detailRow}>
              <Text variant="body" color="secondary">
                {t("hostStand.tableDrawer.guest")}
              </Text>
              <Text variant="body" color="primary">
                {reservation.guestName ?? t("hostStand.panel.unnamed")}
              </Text>
            </div>
            <div className={styles.detailRow}>
              <Text variant="body" color="secondary">
                {t("hostStand.tableDrawer.partySize")}
              </Text>
              <Text variant="body" color="primary">
                {t("hostStand.panel.party", { count: reservation.partySize })}
              </Text>
            </div>
            <div className={styles.detailRow}>
              <Text variant="body" color="secondary">
                {t("hostStand.tableDrawer.time")}
              </Text>
              <Text variant="body" color="primary">
                {t("manageReservation.timeRange", {
                  start: formatTime(reservation.startTime),
                  end: formatTime(reservation.endTime),
                })}
              </Text>
            </div>
            {reservation.guestId ? <GuestAllergies guestId={reservation.guestId} /> : null}
            <BookingWishes reservation={reservation} />
            {notes !== null ? (
              <div className={styles.notesBox}>
                <Text variant="caption" color="secondary">
                  {t("hostStand.tableDrawer.notesHeading")}
                </Text>
                <Text variant="body" color="primary" dir="auto" className={styles.notesText}>
                  {notes}
                </Text>
              </div>
            ) : null}
          </Stack>
        ) : (
          <Text variant="body" color="secondary">
            {t("hostStand.tableDrawer.noReservation")}
          </Text>
        )}

        <Divider spacing="compact" />

        <Stack gap="sm">
          <Text as="h3" variant="label" color="primary">
            {t("hostStand.tableDrawer.actionsHeading")}
          </Text>
          <div className={styles.actions}>
            {reservation && onSeatGuest ? (
              <Button variant="primary" disabled={updatingTo !== null} onClick={onSeatGuest}>
                {t("hostStand.arrival.seatLabel", {
                  name: reservation.guestName ?? t("hostStand.panel.unnamed"),
                  size: reservation.partySize,
                })}
              </Button>
            ) : null}

            {STATUS_ACTIONS[table.status]?.map(({ to, label: action }, index) => (
              <Button
                key={to}
                variant={index === 0 && !onSeatGuest ? "primary" : "secondary"}
                disabled={updatingTo !== null}
                isLoading={updatingTo === to}
                onClick={() => void onStatusChange(table, to)}
              >
                {t(`hostStand.tableDrawer.${action}`)}
              </Button>
            ))}
          </div>
        </Stack>
      </Stack>
    </Drawer>
  );
}
