import { useState, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type {
  TimeWaitlistJoinResult,
  TimeWaitlistStatus,
  TimeWaitlistStatusView,
} from "@mbe/types";
import { Button, Heading, Text } from "@mattbutlerengineering/rialto";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import styles from "./WaitlistConfirmationView.module.css";

const POLL_MS = 30_000;

export interface TimeWaitlistStatusViewProps {
  api: BookingWidgetApiClient;
  venueSlug: string;
  joined: TimeWaitlistJoinResult;
  venueTimezone?: string;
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
  venueTimezone,
  onNewBooking,
}: TimeWaitlistStatusViewProps) {
  const { t } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const [leaving, setLeaving] = useState(false);
  const [localStatus, setLocalStatus] = useState<TimeWaitlistStatus | null>(null);

  const { data } = useQuery<TimeWaitlistStatusView>({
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

  const status: TimeWaitlistStatus = localStatus ?? data.status;

  const handleLeave = useCallback(async () => {
    setLeaving(true);
    try {
      await api.publicVenue.leaveTimeWaitlist(venueSlug, joined.statusToken);
      setLocalStatus("CANCELLED");
    } finally {
      setLeaving(false);
    }
  }, [api, venueSlug, joined.statusToken]);

  const formattedDate = format.formatLongDate(data.serviceDate);

  return (
    <div className={styles.container}>
      <Heading className={styles.heading}>{t(HEADING_KEY_BY_STATUS[status])}</Heading>

      <Text className={styles.smsNote}>
        {t("bookingWidget.timeWaitlist.detail", {
          date: formattedDate,
          time: data.requestedTime,
          count: data.partySize,
        })}
      </Text>

      {status === "WAITING" && (
        <Text className={styles.smsNote}>{t("bookingWidget.timeWaitlist.smsNotice")}</Text>
      )}

      {(status === "WAITING" || status === "OFFERED") && (
        <Button variant="secondary" onClick={handleLeave} disabled={leaving} type="button">
          {leaving
            ? t("bookingWidget.timeWaitlist.leaving")
            : t("bookingWidget.timeWaitlist.leave")}
        </Button>
      )}

      <Button variant="ghost" onClick={onNewBooking} type="button">
        {t("bookingWidget.waitlist.reserveInstead")}
      </Button>
    </div>
  );
}
