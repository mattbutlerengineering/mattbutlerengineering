import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, Drawer, Stack, Tag, Text } from "@mattbutlerengineering/rialto";
import type { Reservation, Table } from "@mbe/types";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { GuestCard } from "../crm/GuestCard.js";
import { LatestStaffNote } from "../crm/LatestStaffNote.js";
import { ProfileNotes } from "../crm/ProfileNotes.js";
import {
  dietaryRestrictionText,
  getSegmentLabel,
  getSegmentVariant,
  isAllergyTag,
  segmentText,
} from "../crm/guest-signals.js";
import { useGuest } from "../../hooks/useGuests.js";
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
import { reservationSheetSize } from "./sheet-size.js";
import styles from "./ReservationSheet.module.css";

export interface ReservationSheetProps {
  reservation: Reservation;
  /** The authoritative table list — the reservation's own `table` snapshot may be stale. */
  tables: Table[];
  /** Venue section names keyed by section id, for displaying guest preferred section (#10485). */
  sectionNames?: ReadonlyMap<string, string>;
  /** Computed by the page from `seatedReservationIds` (ux Decision a). */
  seated: boolean;
  /** The page's clock — lets `occupiedCaption` tell an overrun party from a different one (#5270). */
  now: Date;
  open: boolean;
  onClose: () => void;
  /** Rejects on failure — the sheet owns showing it (architecture § Dialog contracts). */
  onSeat: () => Promise<void>;
  /** The page's seats in flight, which outlive this sheet across a resize. */
  seatFlights?: SeatFlights;
  /** Receives the clicked button, the opener the page returns focus to after a save. */
  onEdit: (opener: HTMLElement) => void;
  /** Receives the clicked button, the opener the page returns focus to when the dialog is dismissed. */
  onCancel: (opener: HTMLElement) => void;
  /** Opens the Mark No-Show confirmation (only offered for CONFIRMED — the only valid source state). */
  onMarkNoShow: (opener: HTMLElement) => void;
  /** Whether More ▾ is open. The page owns it, so the grid's inset can follow the sheet's height. */
  expanded: boolean;
  /** More ▾ was pressed; the owner flips `expanded`. */
  onToggleExpanded: () => void;
}

/**
 * The phone's bottom sheet (ux.md Screen 4): the summary row, the guest's signals, any Special
 * Requests, and the actions, at compact height, or at the default height when there are Special
 * Requests, an occasion or a seating request; More ▾ grows it to the default height and reveals the `GuestCard` and contact details.
 * The height change is a class swap — no transition — so the sheet never animates under a thumb.
 */
export function ReservationSheet({
  reservation,
  tables,
  sectionNames,
  seated,
  now,
  open,
  onClose,
  onSeat,
  seatFlights,
  onEdit,
  onCancel,
  onMarkNoShow,
  expanded,
  onToggleExpanded,
}: ReservationSheetProps) {
  const fmt = useVenueFormat();
  const { t } = useTranslation();
  const detailId = useId();

  const table = findReservationTable(reservation, tables);
  const tableNames = reservationTableNames(reservation, tables);
  const preferredSectionName = reservation.preferredSectionId
    ? sectionNames?.get(reservation.preferredSectionId)
    : undefined;
  const caption = occupiedCaption(reservation, table, now, t, seated);
  const { seating, failure, seatRef, seat } = useSeatGuest(reservation.id, onSeat, seatFlights);
  const {
    data: guest,
    isLoading: guestLoading,
    error: guestError,
    refetch: refetchGuest,
  } = useGuest(reservation.guestId);
  const {
    data: deposit,
    isLoading: depositLoading,
    error: depositError,
  } = useDepositByReservation(reservation.id);

  const segmentLabel = guest ? getSegmentLabel(guest.visitCount, guest.tags) : null;
  const allergies = (guest?.dietaryRestrictions ?? []).filter(isAllergyTag);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      side="bottom"
      size={reservationSheetSize(reservation, expanded, guest)}
      title={reservation.guestName || t("timeline.guest")}
    >
      <Stack gap="md">
        <div className={styles.summary}>
          <Text as="span" variant="caption" color="secondary">
            {t("timeline.partyOf", { count: reservation.partySize })}
          </Text>
          <Text as="span" variant="caption" color="tertiary" aria-hidden="true">
            ·
          </Text>
          <Text as="span" variant="caption" color="secondary">
            {fmt.formatTime(reservation.startTime)}
          </Text>
          <Text as="span" variant="caption" color="tertiary" aria-hidden="true">
            ·
          </Text>
          {tableNames ? (
            <Text as="span" variant="caption" color="secondary">
              {tableNames}
            </Text>
          ) : (
            <>
              <Text as="span" variant="caption" color="secondary" aria-hidden="true">
                —
              </Text>
              <Text as="span" className={styles.visuallyHidden}>
                {t("timeline.tableUnknown")}
              </Text>
            </>
          )}
          <Text as="span" variant="caption" color="tertiary" aria-hidden="true">
            ·
          </Text>
          <Text as="span" variant="caption" color="primary" className={styles.status}>
            {statusWord(reservation, seated, t)}
          </Text>
        </div>

        {caption && (
          <Text variant="caption" color="secondary" as="div">
            {caption}
          </Text>
        )}

        {segmentLabel && (
          <Stack direction="row" gap="xs" wrap>
            <Badge variant={getSegmentVariant(segmentLabel)} size="sm">
              {segmentText(segmentLabel, t)}
            </Badge>
            {allergies.map((restriction) => (
              <Tag key={restriction} variant="error">
                {t("timeline.sheet.allergy", {
                  restriction: dietaryRestrictionText(restriction, t),
                })}
              </Tag>
            ))}
          </Stack>
        )}

        {guestLoading && !expanded && (
          <Text variant="caption" color="secondary">
            {t("crm.card.checkingAllergies")}
          </Text>
        )}

        {/* Said here because no allergy tag would otherwise read as no allergy (#14528). */}
        {guestError && !guest && !expanded && (
          <ErrorRetryBanner
            title={t("crm.card.loadFailedTitle")}
            error={t("crm.card.loadFailed")}
            onRetry={() => void refetchGuest()}
          />
        )}

        {/* Opened up, the guest card says it instead. */}
        {!expanded && <ProfileNotes notes={guest?.notes} />}
        {!expanded && <LatestStaffNote notes={guest?.staffNotes} />}

        <CancellationDetails reservation={reservation} />

        <OverrideDetails reason={reservation.overrideReason} />

        <BookingWishes reservation={reservation} />

        <SpecialRequestsTicket notes={reservation.notes} />

        <TimeUpgradeHistorySection venueId={reservation.venueId} reservationId={reservation.id} />

        {failure && (
          <ErrorRetryBanner
            title={t("timeline.details.seatFailed")}
            error={failure.detail}
            details={failure.raw}
          />
        )}

        <div className={styles.actions}>
          {canSeat(reservation, table) && (
            <Button
              ref={seatRef}
              variant="secondary"
              onClick={() => void seat()}
              isLoading={seating}
              loadingText={t("timeline.details.seating")}
            >
              {t("timeline.details.seat")}
            </Button>
          )}
          <Button
            data-testid={RESERVATION_EDIT_TEST_ID}
            variant="primary"
            onClick={(event) => onEdit(event.currentTarget)}
            disabled={seating}
          >
            {t("timeline.sheet.edit")}
          </Button>
          {(reservation.status === "PENDING" || reservation.status === "CONFIRMED") && (
            <Button
              variant="ghost"
              onClick={(event) => onCancel(event.currentTarget)}
              disabled={seating}
            >
              {t("timeline.sheet.cancel")}
            </Button>
          )}
          {canMarkNoShow(reservation) && (
            <Button
              variant="ghost"
              onClick={(event) => onMarkNoShow(event.currentTarget)}
              disabled={seating}
            >
              {t("timeline.details.noShow")}
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={onToggleExpanded}
            aria-expanded={expanded}
            aria-controls={expanded ? detailId : undefined}
            disabled={seating}
          >
            {t("timeline.sheet.more")}{" "}
            <Text as="span" aria-hidden="true">
              ▾
            </Text>
          </Button>
        </div>

        {expanded && (
          <Stack id={detailId} gap="md">
            {reservation.guestId && <GuestCard guestId={reservation.guestId} />}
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
            <StaffDepositSection
              key={reservation.id}
              reservationId={reservation.id}
              existingDeposit={deposit ?? null}
              isLoading={depositLoading}
              fetchError={depositError}
            />
          </Stack>
        )}
      </Stack>
    </Drawer>
  );
}
