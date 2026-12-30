import { InviteRsvpChip } from "./InviteRsvpChip.js";
import { useTranslation } from "react-i18next";
import { Button, Divider, Stack, Text } from "@mattbutlerengineering/rialto";
import type { Reservation, Table } from "@mbe/types";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { GuestCard } from "../crm/GuestCard.js";
import { useDepositByReservation } from "../../hooks/useDeposits.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import {
  RESERVATION_EDIT_TEST_ID,
  findReservationTable,
  reservationTableNames,
  occupiedCaption,
  statusWord,
  useSeatGuest,
  type SeatFlights,
} from "./seat-guest.js";
import { canMarkNoShow, canSeat } from "../../utils/seating.js";
import { StaffDepositSection } from "./StaffDepositSection.js";
import { BookingWishes } from "./BookingWishes.js";
import { CancellationDetails } from "./CancellationDetails.js";
import { OverrideDetails } from "./OverrideDetails.js";
import { SpecialRequestsTicket } from "./SpecialRequestsTicket.js";
import { TimeUpgradeHistorySection } from "./TimeUpgradeHistorySection.js";
import styles from "./ReservationDetails.module.css";

export interface ReservationDetailsProps {
  reservation: Reservation;
  /** The authoritative table list — the reservation's own `table` snapshot may be stale. */
  tables: Table[];
  /** Venue section names keyed by section id, for displaying guest preferred section (#10485). */
  sectionNames?: ReadonlyMap<string, string>;
  /** Computed by the page from `seatedReservationIds` (ux Decision a). */
  seated: boolean;
  /** The page's clock — lets `occupiedCaption` tell an overrun party from a different one (#5270). */
  now: Date;
  /** Receives the clicked button, the opener the page returns focus to after a save. */
  onEdit: (opener: HTMLElement) => void;
  /** Rejects on failure — the panel owns showing it (architecture § Dialog contracts). */
  onSeat: () => Promise<void>;
  /** The page's seats in flight, which outlive this panel across a resize. */
  seatFlights?: SeatFlights;
  /** Receives the clicked button, the opener the page returns focus to when the dialog is dismissed. */
  onCancel: (opener: HTMLElement) => void;
  /** Opens the Mark No-Show confirmation (only offered for CONFIRMED — the only valid source state). */
  onMarkNoShow: (opener: HTMLElement) => void;
}

function getStatusBadgeClass(reservation: Reservation, seated: boolean): string {
  if (seated) return styles.statusSeated ?? "";
  switch (reservation.status) {
    case "CONFIRMED":
      return styles.statusConfirmed ?? "";
    case "PENDING":
      return styles.statusPending ?? "";
    case "COMPLETED":
      return styles.statusCompleted ?? "";
    case "CANCELLED":
      return styles.statusCancelled ?? "";
    default:
      return styles.statusNoShow ?? "";
  }
}

/**
 * The desktop sidebar's detail panel (ux.md Screen 5): says what is true about this party, and the
 * one thing the Host does is tap Seat Guest exactly once. A rejected `onSeat` is rendered here as
 * "Guest not seated." with focus back on the button; the page never sees the failure.
 */
export function ReservationDetails({
  reservation,
  tables,
  sectionNames,
  seated,
  now,
  onEdit,
  onSeat,
  seatFlights,
  onCancel,
  onMarkNoShow,
}: ReservationDetailsProps) {
  const fmt = useVenueFormat();
  const { t } = useTranslation();
  const table = findReservationTable(reservation, tables);
  const tableNames = reservationTableNames(reservation, tables);
  const preferredSectionName = reservation.preferredSectionId
    ? sectionNames?.get(reservation.preferredSectionId)
    : undefined;
  const caption = occupiedCaption(reservation, table, now, t, seated);
  const { seating, failure, seatRef, seat } = useSeatGuest(reservation.id, onSeat, seatFlights);
  const {
    data: deposit,
    isLoading: depositLoading,
    error: depositError,
  } = useDepositByReservation(reservation.id);

  return (
    <Stack gap="lg" className={styles.detailsStack}>
      {reservation.guestId ? (
        <>
          <GuestCard guestId={reservation.guestId} />
          <Divider />
        </>
      ) : (
        <div>
          <Text variant="label" color="secondary">
            {t("timeline.details.guest")}
          </Text>
          <Text variant="display" as="div">
            {reservation.guestName || t("timeline.guest")}
          </Text>
        </div>
      )}

      {reservation.guestEmail && (
        <div>
          <Text variant="label" color="secondary">
            {t("timeline.details.email")}
          </Text>
          <Text variant="body" as="div">
            {reservation.guestEmail}
          </Text>
        </div>
      )}

      {reservation.guestPhone && (
        <div>
          <Text variant="label" color="secondary">
            {t("timeline.details.phone")}
          </Text>
          <Text variant="body" as="div">
            {reservation.guestPhone}
          </Text>
        </div>
      )}

      <div>
        <Text variant="label" color="secondary">
          {t("timeline.details.time")}
        </Text>
        <Text variant="body" as="div">
          {fmt.formatTime(reservation.startTime)}
          {" - "}
          {fmt.formatTime(reservation.endTime)}
        </Text>
      </div>

      <div>
        <Text variant="label" color="secondary">
          {t("timeline.details.partySize")}
        </Text>
        <Text variant="body" as="div">
          {t("timeline.guests", { count: reservation.partySize })}
        </Text>
        <InviteRsvpChip rsvp={reservation.inviteRsvp} />
      </div>

      <div>
        <Text variant="label" color="secondary">
          {t("timeline.details.table")}
        </Text>
        <Text variant="body" as="div">
          {tableNames ? (
            tableNames
          ) : (
            <>
              <Text as="span" aria-hidden="true">
                —
              </Text>
              <Text as="span" className={styles.visuallyHidden}>
                {t("timeline.tableUnknown")}
              </Text>
            </>
          )}
        </Text>
      </div>

      {preferredSectionName && (
        <div>
          <Text variant="label" color="secondary">
            {t("timeline.details.preferredSection")}
          </Text>
          <Text variant="body" as="div">
            {preferredSectionName}
          </Text>
        </div>
      )}

      <div>
        <Text variant="label" color="secondary">
          {t("timeline.details.status")}
        </Text>
        <Text className={`${styles.statusBadge} ${getStatusBadgeClass(reservation, seated)}`}>
          {statusWord(reservation, seated, t)}
        </Text>
        {caption && (
          <Text variant="caption" color="secondary" as="div" className={styles.statusCaption}>
            {caption}
          </Text>
        )}
      </div>

      <CancellationDetails reservation={reservation} />

      <OverrideDetails reason={reservation.overrideReason} />

      <BookingWishes reservation={reservation} />

      <SpecialRequestsTicket notes={reservation.notes} />

      <TimeUpgradeHistorySection venueId={reservation.venueId} reservationId={reservation.id} />

      <StaffDepositSection
        key={reservation.id}
        reservationId={reservation.id}
        existingDeposit={deposit ?? null}
        isLoading={depositLoading}
        fetchError={depositError}
      />

      {failure && (
        <ErrorRetryBanner
          title={t("timeline.details.seatFailed")}
          error={failure.detail}
          details={failure.raw}
        />
      )}

      <Stack gap="sm" className={styles.actionsDivider}>
        <Button
          data-testid={RESERVATION_EDIT_TEST_ID}
          variant="primary"
          onClick={(event) => onEdit(event.currentTarget)}
          className={styles.fullWidth}
          disabled={seating}
        >
          {t("timeline.details.edit")}
        </Button>
        {canSeat(reservation, table) && (
          <Button
            ref={seatRef}
            variant="secondary"
            onClick={() => void seat()}
            className={styles.fullWidth}
            isLoading={seating}
            loadingText={t("timeline.details.seating")}
          >
            {t("timeline.details.seat")}
          </Button>
        )}
        {(reservation.status === "PENDING" || reservation.status === "CONFIRMED") && (
          <Button
            variant="ghost"
            onClick={(event) => onCancel(event.currentTarget)}
            className={styles.fullWidth}
            disabled={seating}
          >
            {t("timeline.details.cancel")}
          </Button>
        )}
        {canMarkNoShow(reservation) && (
          <Button
            variant="ghost"
            onClick={(event) => onMarkNoShow(event.currentTarget)}
            className={styles.fullWidth}
            disabled={seating}
          >
            {t("timeline.details.noShow")}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}
