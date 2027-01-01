import { useState, useCallback, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type {
  TimeWaitlistJoinResult,
  TimeWaitlistStatus,
  TimeWaitlistStatusView,
} from "@mbe/types";
import { Alert, Button, Heading, Text } from "@mattbutlerengineering/rialto";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeGuestApiError } from "../../lib/describe-api-error.js";
import { arrivalDate } from "../../utils/service-day.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./WaitlistConfirmationView.module.css";

const POLL_MS = 30_000;

export interface TimeWaitlistStatusViewProps {
  api: BookingWidgetApiClient;
  venueSlug: string;
  joined: TimeWaitlistJoinResult;
  /** ISO instant of the seating asked for, when known. */
  startTime?: string;
  venueTimezone?: string;
  smsEnabled?: boolean;
  onClaim?: (claimToken: string) => void | Promise<void>;
  claiming?: boolean;
  claimError?: string | null;
  onNewBooking: () => void;
}

const HEADING_KEY_BY_STATUS = {
  WAITING: "bookingWidget.timeWaitlist.addedHeading",
  OFFERED: "bookingWidget.timeWaitlist.offeredHeading",
  CLAIMED: "bookingWidget.timeWaitlist.claimedHeading",
  EXPIRED: "bookingWidget.timeWaitlist.expiredHeading",
  CANCELLED: "bookingWidget.timeWaitlist.cancelledHeading",
} as const;

export function TimeWaitlistStatusView({
  api,
  venueSlug,
  joined,
  startTime,
  venueTimezone,
  smsEnabled = true,
  onClaim,
  claiming = false,
  claimError = null,
  onNewBooking,
}: TimeWaitlistStatusViewProps) {
  const { t } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState<TimeWaitlistStatus | null>(null);

  const { data, refetch } = useQuery<TimeWaitlistStatusView>({
    queryKey: ["time-waitlist-status", venueSlug, joined.statusToken],
    queryFn: () => api.publicVenue.timeWaitlistStatus(venueSlug, joined.statusToken),
    initialData: {
      serviceDate: joined.serviceDate,
      requestedTime: joined.requestedTime,
      partySize: joined.partySize,
      status: joined.status,
      offerExpiresAt: null,
      claimToken: null,
    },
    refetchInterval: (query) => {
      if (localStatus === "CANCELLED") return false;
      const status = query.state.data?.status;
      return status === "WAITING" || status === "OFFERED" ? POLL_MS : false;
    },
    refetchIntervalInBackground: false,
    retry: false,
  });

  // A refused claim has already moved the entry on, to expired or back in line.
  useEffect(() => {
    if (claimError) void refetch();
  }, [claimError, refetch]);

  // The offer a refusal was about, so a later offer doesn't inherit its message (#15212).
  const [seenError, setSeenError] = useState<string | null>(null);
  const [refusedToken, setRefusedToken] = useState<string | null>(null);
  if (claimError !== seenError) {
    setSeenError(claimError);
    setRefusedToken(claimError ? data.claimToken : null);
  }

  const status: TimeWaitlistStatus = localStatus ?? data.status;
  const refusalIsStale =
    status === "OFFERED" && data.claimToken !== null && data.claimToken !== refusedToken;

  const handleLeave = useCallback(async () => {
    setLeaving(true);
    setLeaveError(null);
    try {
      await api.publicVenue.leaveTimeWaitlist(venueSlug, joined.statusToken);
      setLocalStatus("CANCELLED");
    } catch (err) {
      setLeaveError(describeGuestApiError(err, t).detail);
    } finally {
      setLeaving(false);
    }
  }, [api, venueSlug, joined.statusToken, t]);

  const formattedDate = format.formatLongDate(
    startTime ? arrivalDate(data.serviceDate, startTime, venueTimezone) : data.serviceDate
  );

  return (
    <div className={styles.container}>
      <Heading className={styles.heading}>{t(HEADING_KEY_BY_STATUS[status])}</Heading>

      <Text className={styles.smsNote}>
        {t("bookingWidget.timeWaitlist.detail", {
          date: formattedDate,
          time: format.formatLocalTime(data.requestedTime),
          count: data.partySize,
        })}
      </Text>

      {status === "WAITING" && smsEnabled && (
        <Text className={styles.smsNote}>{t("bookingWidget.timeWaitlist.smsNotice")}</Text>
      )}

      {status === "WAITING" && !smsEnabled && (
        <Text variant="caption" color="secondary" className={styles.smsNote}>
          {t("bookingWidget.timeWaitlist.notificationsUnavailable")}
        </Text>
      )}

      {status === "OFFERED" && data.offerExpiresAt && (
        <Text className={styles.smsNote}>
          {t("bookingWidget.timeWaitlist.claimBy", {
            time: format.formatTime(data.offerExpiresAt),
          })}
        </Text>
      )}

      {claimError && !refusalIsStale && (
        <Alert variant="error" title={t("bookingWidget.timeWaitlist.claimFailedTitle")}>
          {claimError}
        </Alert>
      )}

      {leaveError && (
        <Alert variant="error" title={t("bookingWidget.timeWaitlist.leaveFailedTitle")}>
          {leaveError}
        </Alert>
      )}

      {status === "OFFERED" && data.claimToken && onClaim && (
        <Button
          variant="primary"
          onClick={() => void onClaim(data.claimToken!)}
          disabled={claiming || leaving}
          type="button"
          isLoading={claiming}
          loadingText={t("bookingWidget.timeWaitlist.claiming")}
        >
          {t("bookingWidget.timeWaitlist.claim")}
        </Button>
      )}

      {(status === "WAITING" || status === "OFFERED") && (
        <ConfirmButton
          variant="secondary"
          ask={{
            title: t("bookingWidget.timeWaitlist.leaveAsk.title"),
            description: t("bookingWidget.timeWaitlist.leaveAsk.description"),
            confirmLabel: t("bookingWidget.timeWaitlist.leaveAsk.confirm"),
            keepLabel: t("bookingWidget.timeWaitlist.leaveAsk.keep"),
          }}
          onConfirm={() => void handleLeave()}
          disabled={leaving || claiming}
          type="button"
          isLoading={leaving}
          loadingText={t("bookingWidget.timeWaitlist.leaving")}
        >
          {t("bookingWidget.timeWaitlist.leave")}
        </ConfirmButton>
      )}

      <Button variant="ghost" onClick={onNewBooking} type="button">
        {t("bookingWidget.waitlist.reserveInstead")}
      </Button>
    </div>
  );
}
