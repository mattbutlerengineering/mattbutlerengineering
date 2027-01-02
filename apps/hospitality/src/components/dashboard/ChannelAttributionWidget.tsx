import { useTranslation } from "react-i18next";
import { Card, EmptyState, Text } from "@mattbutlerengineering/rialto";
import { BOOKING_CHANNELS, type BookingChannel, type BookingSourceCounts } from "@mbe/types";
import styles from "./ChannelAttributionWidget.module.css";

/** The two channels the card leads with; every other one is listed only when used. */
const LEAD_CHANNELS = ["direct", "guest_agent"] as const;

interface ChannelAttributionWidgetProps {
  readonly bySource: BookingSourceCounts;
}

export function ChannelAttributionWidget({ bySource }: ChannelAttributionWidgetProps) {
  const { t } = useTranslation();
  const label = (channel: BookingChannel) =>
    channel === "unspecified" ? t("home.channels.unspecified") : t(`night.channels.${channel}`);
  const hasBookings = BOOKING_CHANNELS.some((channel) => bySource[channel] > 0);
  const others = BOOKING_CHANNELS.filter(
    (channel) => !LEAD_CHANNELS.some((lead) => lead === channel) && bySource[channel] > 0
  ).sort((a, b) => bySource[b] - bySource[a]);

  return (
    <Card title={t("home.channels.title")}>
      {!hasBookings ? (
        <EmptyState
          illustration="dashboard"
          size="sm"
          heading={t("home.channels.empty")}
          description={t("home.reservations.emptyDescription")}
        />
      ) : (
        <>
          <div className={styles.lead}>
            {LEAD_CHANNELS.map((channel) => (
              <div key={channel} className={styles.figure} data-testid={`channel-${channel}`}>
                <Text className={styles.figureValue}>{bySource[channel]}</Text>
                <Text className={styles.label}>{label(channel)}</Text>
              </div>
            ))}
          </div>
          <Text className={styles.label}>{t("home.channels.noFee")}</Text>
          {others.length > 0 && (
            <ul className={styles.list}>
              {others.map((channel) => (
                <li key={channel} className={styles.row}>
                  <Text className={styles.label}>{label(channel)}</Text>
                  <Text className={styles.value}>{bySource[channel]}</Text>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
