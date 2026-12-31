import { useId } from "react";
import { Button, PaperStamp, PaperTicket, Stack, Text } from "@mattbutlerengineering/rialto";
import type { Reservation, PublicVenueConfig, TimeSlot } from "@mbe/types";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { arrivalDate } from "../../utils/service-day.js";
import { buildReservationIcs, downloadIcsFile, type IcsVenue } from "../../utils/ics.js";
import { buildGoogleCalendarUrl, buildOutlookCalendarUrl } from "../../utils/calendarLinks.js";
import { specialRequestsText } from "../../utils/reservation-display.js";
import { PartyInviteCard } from "../manage-reservation/PartyInviteCard.js";
import { TimeUpgradeCard } from "../manage-reservation/TimeUpgradeCard.js";
import styles from "./ConfirmationView.module.css";

export interface ConfirmationViewProps {
  reservation: Reservation;
  onNewBooking: () => void;
  cancellationUrl?: string;
  /** The booking's manage token; when present the guest can share an invite to their party. */
  manageToken?: string;
  depositAmountCents?: number | null;
  /** The part of the deposit charged when the guest dines (#14805). */
  upgradeFeeCents?: number | null;
  depositCurrency?: string | null;
  cancellationPolicySummary?: string | null;
  /**
   * The booking venue's public config (name + ianaTimezone). Powers the
   * "Add to calendar" section — omitted/null hides the section entirely
   * rather than guessing a timezone.
   */
  venueConfig?: PublicVenueConfig | null;
  /**
   * IANA timezone to display the reservation time in. Falls back to
   * `venueConfig.ianaTimezone`, then device-local, if omitted (#4976).
   */
  venueTimezone?: string;
  /**
   * The page was restored from the back-forward cache and the reservation
   * has not been re-read yet. Hide the frozen CONFIRMED stamp until it has.
   */
  revalidating?: boolean;
  /** Optional preferred venue-local time (`HH:mm`) from the booking search (#13119). */
  preferredTime?: string | null;
  /** Search result slots used to suggest earlier time-upgrade targets. */
  candidateSlots?: readonly TimeSlot[];
}

/** Builds the .ics content and triggers a same-tab file download. */
function calendarVenue(venueConfig: PublicVenueConfig): IcsVenue {
  return { ...venueConfig, address: venueConfig.profile?.address };
}

function downloadReservationIcs(
  reservation: Reservation,
  venueConfig: PublicVenueConfig,
  t: TFunction,
  cancellationUrl?: string
): void {
  const icsContent = buildReservationIcs(reservation, calendarVenue(venueConfig), t, {
    cancellationUrl,
  });
  downloadIcsFile(icsContent, `reservation-${reservation.id.slice(-8)}.ics`);
}

/**
 * What to say about the confirmation send (#13926). The service emails one only
 * to a guest who gave an address, unless the venue switched it off, and never
 * texts one. An unknown switch claims neither way.
 */
function contactLineKey(
  guestEmail: string | null | undefined,
  venueConfig: PublicVenueConfig | null | undefined
) {
  const enabled = venueConfig?.confirmationEmailEnabled;
  if (!guestEmail || enabled === false) return "bookingWidget.confirmation.contactLine";
  return enabled === true
    ? "bookingWidget.confirmation.emailSentLine"
    : "bookingWidget.confirmation.savedContactLine";
}

export function ConfirmationView({
  reservation,
  onNewBooking,
  cancellationUrl,
  manageToken,
  depositAmountCents,
  upgradeFeeCents,
  depositCurrency,
  cancellationPolicySummary,
  venueConfig,
  venueTimezone,
  revalidating = false,
  preferredTime = null,
  candidateSlots,
}: ConfirmationViewProps) {
  const specialRequestsId = useId();
  const requests = specialRequestsText(reservation.notes);
  const contact = reservation.guestEmail || reservation.guestPhone;
  const { t } = useTranslation();
  const timezone = venueTimezone ?? venueConfig?.ianaTimezone ?? "";
  const format = useVenueFormat({
    ianaTimezone: timezone,
    currencyCode: depositCurrency ?? "usd",
  });
  const formattedDate = format.formatLongDateWithYear(
    arrivalDate(reservation.date, reservation.startTime, timezone)
  );
  const formattedTime = format.formatTime(reservation.startTime);
  // A confirmation rendered before any status is known (the moment of booking)
  // is still a live reservation. Only a terminal status replaces that screen.
  const cancelled = reservation.status === "CANCELLED";
  const active =
    !cancelled && reservation.status !== "COMPLETED" && reservation.status !== "NO_SHOW";

  if (revalidating) {
    return (
      <div className={styles.container}>
        <Text variant="display" as="h2" align="center" role="status">
          {t("bookingWidget.confirmation.checking")}
        </Text>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div>
        <Text variant="display" as="h2" align="center">
          {active
            ? t("bookingWidget.confirmation.title")
            : cancelled
              ? t("manageReservation.cancelled")
              : t("bookingWidget.confirmation.notActive")}
        </Text>
        {active && (
          <Text variant="caption" color="secondary" align="center">
            {t("bookingWidget.confirmation.subtitle")}
          </Text>
        )}
      </div>

      {/* The keepsake: a stamped ticket that tears its stub */}
      <PaperTicket
        stub={
          <Stack gap="xs" align="center">
            <Text variant="caption" color="secondary">
              {t("bookingWidget.confirmation.confirmationNumber")}
            </Text>
            <Text variant="body" mono>
              {reservation.id.slice(-8).toUpperCase()}
            </Text>
          </Stack>
        }
      >
        <Stack gap="sm" align="center">
          {venueConfig && (
            <Text variant="label" className={styles.detailValue}>
              {venueConfig.name}
            </Text>
          )}
          {active ? (
            <PaperStamp>{t("bookingWidget.confirmation.stamp")}</PaperStamp>
          ) : (
            cancelled && (
              <PaperStamp tone="danger">
                {t("bookingWidget.confirmation.cancelledStamp")}
              </PaperStamp>
            )
          )}
        </Stack>
      </PaperTicket>

      {/* Reservation details */}
      <div className={styles.detailsCard}>
        <Text variant="label" as="h3" className={styles.detailsTitle}>
          {t("bookingWidget.confirmation.detailsTitle")}
        </Text>
        <dl className={styles.detailsList}>
          <div className={styles.detailRow}>
            <Text variant="caption" color="secondary" as="dt">
              {t("bookingWidget.confirmation.date")}
            </Text>
            <Text variant="caption" as="dd">
              {formattedDate}
            </Text>
          </div>
          <div className={styles.detailRow}>
            <Text variant="caption" color="secondary" as="dt">
              {t("bookingWidget.confirmation.time")}
            </Text>
            <Text variant="caption" as="dd">
              {formattedTime}
            </Text>
          </div>
          <div className={styles.detailRow}>
            <Text variant="caption" color="secondary" as="dt">
              {t("bookingWidget.confirmation.partySize")}
            </Text>
            <Text variant="caption" as="dd">
              {t("bookingWidget.guests", { count: reservation.partySize })}
            </Text>
          </div>
          {reservation.guestName && (
            <div className={styles.detailRow}>
              <Text variant="caption" color="secondary" as="dt">
                {t("bookingWidget.confirmation.name")}
              </Text>
              <Text variant="caption" as="dd" className={styles.detailValue}>
                {reservation.guestName}
              </Text>
            </div>
          )}
          {reservation.table && (
            <div className={styles.detailRow}>
              <Text variant="caption" color="secondary" as="dt">
                {t("bookingWidget.confirmation.table")}
              </Text>
              <Text variant="caption" as="dd" className={styles.detailValue}>
                {reservation.table.tableNumber || reservation.table.name}
              </Text>
            </div>
          )}
        </dl>
      </div>

      {/* Special Requests, said back verbatim */}
      {requests !== null && (
        <div className={styles.detailsCard} role="group" aria-labelledby={specialRequestsId}>
          <Text
            id={specialRequestsId}
            variant="label"
            as="h3"
            color="secondary"
            className={styles.detailsTitle}
          >
            {t("bookingWidget.specialRequests.label")}
          </Text>
          <Stack gap="sm">
            <Text variant="caption" color="secondary">
              {t("bookingWidget.specialRequests.acknowledgement")}
            </Text>
            <Text
              variant="caption"
              color="primary"
              dir="auto"
              data-testid="special-requests-words"
              className={styles.requestsText}
            >
              {requests}
            </Text>
          </Stack>
        </div>
      )}

      {/* Deposit authorization notice */}
      {active && depositAmountCents != null && depositAmountCents > 0 && (
        <div className={styles.detailsCard}>
          <Text variant="label" as="h3" className={styles.detailsTitle}>
            {t("bookingWidget.confirmation.deposit")}
          </Text>
          <Text variant="caption" color="secondary">
            {t(
              upgradeFeeCents
                ? cancellationPolicySummary
                  ? "bookingWidget.confirmation.depositNoticeUpgrade"
                  : "bookingWidget.confirmation.depositNoticeUpgradeNoFees"
                : cancellationPolicySummary
                  ? "bookingWidget.confirmation.depositNotice"
                  : "bookingWidget.confirmation.depositNoticeNoFees",
              {
                amount: format.formatMoney(depositAmountCents),
                fee: format.formatMoney(upgradeFeeCents ?? 0),
              }
            )}
          </Text>
        </div>
      )}

      {/* Cancellation policy summary */}
      {active && cancellationPolicySummary && (
        <div className={styles.detailsCard}>
          <Text variant="label" as="h3" className={styles.detailsTitle}>
            {t("bookingWidget.confirmation.cancellationPolicy")}
          </Text>
          <Text variant="caption" color="secondary" className={styles.detailValue}>
            {cancellationPolicySummary}
          </Text>
        </div>
      )}

      {/* Contact info note */}
      {active && contact && (
        <Text variant="caption" color="secondary" align="center" className={styles.contactLine}>
          {t(contactLineKey(reservation.guestEmail, venueConfig), { contact })}
        </Text>
      )}

      {/* Add to calendar — hidden until venue config (name + timezone) is available */}
      {active && venueConfig && (
        <div className={styles.detailsCard}>
          <Text variant="label" as="h3" className={styles.detailsTitle}>
            {t("bookingWidget.calendar.title")}
          </Text>
          <div className={styles.calendarActions}>
            <Button
              variant="secondary"
              onClick={() => downloadReservationIcs(reservation, venueConfig, t, cancellationUrl)}
            >
              {t("bookingWidget.calendar.appleOrOther")}
            </Button>
            <a
              href={buildGoogleCalendarUrl(reservation, calendarVenue(venueConfig), t, {
                cancellationUrl,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.calendarLink}
            >
              {t("bookingWidget.calendar.google")}
            </a>
            <a
              href={buildOutlookCalendarUrl(reservation, calendarVenue(venueConfig), t, {
                cancellationUrl,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.calendarLink}
            >
              {t("bookingWidget.calendar.outlook")}
            </a>
          </div>
        </div>
      )}

      {active && manageToken && venueConfig?.timeUpgradesEnabled === true && (
        <TimeUpgradeCard
          token={manageToken}
          reservation={reservation}
          ianaTimezone={venueTimezone ?? venueConfig.ianaTimezone}
          currencyCode={depositCurrency ?? venueConfig.currencyCode}
          fetchOnMount
          preferredTime={preferredTime}
          candidateSlots={candidateSlots}
          showDecline
        />
      )}

      {active && manageToken && <PartyInviteCard token={manageToken} />}

      {/* Actions */}
      <div className={styles.actions}>
        {active && cancellationUrl && (
          <Button
            variant="ghost"
            onClick={() => {
              window.location.href = cancellationUrl;
            }}
            className={styles.fullWidth}
          >
            {t("bookingWidget.confirmation.manage")}
          </Button>
        )}
        <Button variant="secondary" onClick={onNewBooking} className={styles.fullWidth}>
          {t("bookingWidget.confirmation.another")}
        </Button>
      </div>
    </div>
  );
}
