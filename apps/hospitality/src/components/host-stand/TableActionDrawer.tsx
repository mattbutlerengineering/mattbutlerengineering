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
  readonly isUpdating: boolean;
  readonly error?: string | null;
  readonly formatTime: (iso: string) => string;
  readonly onStatusChange: (table: Table, targetStatus: TableStatus) => Promise<void>;
  /** Seats the guest shown; absent when they are not due, or cannot be seated here. */
  readonly onSeatGuest?: () => void;
  readonly onClose: () => void;
}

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
  isUpdating,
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
              <Button variant="primary" disabled={isUpdating} onClick={onSeatGuest}>
                {t("hostStand.arrival.seatLabel", {
                  name: reservation.guestName ?? t("hostStand.panel.unnamed"),
                  size: reservation.partySize,
                })}
              </Button>
            ) : null}

            {table.status === "AVAILABLE" ? (
              <Button
                variant={onSeatGuest ? "secondary" : "primary"}
                disabled={isUpdating}
                isLoading={isUpdating}
                onClick={() => void onStatusChange(table, "OCCUPIED")}
              >
                {t("hostStand.tableDrawer.seatWalkIn")}
              </Button>
            ) : null}

            {table.status === "OCCUPIED" ? (
              <Button
                variant="primary"
                disabled={isUpdating}
                isLoading={isUpdating}
                onClick={() => void onStatusChange(table, "DIRTY")}
              >
                {t("hostStand.tableDrawer.markDirty")}
              </Button>
            ) : null}

            {table.status === "DIRTY" ? (
              <>
                <Button
                  variant="primary"
                  disabled={isUpdating}
                  isLoading={isUpdating}
                  onClick={() => void onStatusChange(table, "AVAILABLE")}
                >
                  {t("hostStand.tableDrawer.markAvailable")}
                </Button>
                <Button
                  variant="secondary"
                  disabled={isUpdating}
                  isLoading={isUpdating}
                  onClick={() => void onStatusChange(table, "READY")}
                >
                  {t("hostStand.tableDrawer.markReady")}
                </Button>
              </>
            ) : null}

            {table.status === "READY" ? (
              <Button
                variant="primary"
                disabled={isUpdating}
                isLoading={isUpdating}
                onClick={() => void onStatusChange(table, "AVAILABLE")}
              >
                {t("hostStand.tableDrawer.markAvailable")}
              </Button>
            ) : null}
          </div>
        </Stack>
      </Stack>
    </Drawer>
  );
}
