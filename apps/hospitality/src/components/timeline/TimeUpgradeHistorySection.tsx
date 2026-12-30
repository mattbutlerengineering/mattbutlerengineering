import { useTranslation } from "react-i18next";
import { Badge, Stack, Text } from "@mattbutlerengineering/rialto";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useReservationEvents, useVenueTimeUpgradeChanges } from "../../hooks/useTimeUpgrades.js";
import { EVENT_TIME, eventWord } from "../recovery/evidence-words.js";
import { timeUpgradeReasonText } from "./time-upgrade-reason.js";
import styles from "./TimeUpgradeHistorySection.module.css";

export interface TimeUpgradeHistorySectionProps {
  venueId: string | null | undefined;
  reservationId: string;
}

/**
 * Reservation details/sheet panel showing original vs current times, upgrade reason,
 * notification follow-up state, and chronological event history (#13124).
 * Renders nothing when the reservation has no time-upgrade activity and no move events.
 */
export function TimeUpgradeHistorySection({
  venueId,
  reservationId,
}: TimeUpgradeHistorySectionProps) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();

  const changesQuery = useVenueTimeUpgradeChanges({
    venueId,
    reservationId,
    enabled: Boolean(venueId),
  });
  const eventsQuery = useReservationEvents({
    reservationId,
    enabled: Boolean(venueId),
  });

  const changes = changesQuery.data ?? [];
  const events = eventsQuery.data?.data ?? [];
  const latest = changes[0] ?? null;
  const latestReason = latest && timeUpgradeReasonText(latest, t);
  const hasUpgradeEvent = events.some(
    (event) => event.kind === "moved" && event.actorId === "time-upgrade"
  );

  if (!latest && !hasUpgradeEvent) return null;

  return (
    <section
      className={styles.section}
      aria-label={t("timeUpgrades.details.heading")}
      data-testid="time-upgrade-history-section"
    >
      <Stack gap="sm">
        <Text variant="label" color="secondary">
          {t("timeUpgrades.details.heading")}
        </Text>

        {latest && (
          <Stack gap="xs">
            <div className={styles.row}>
              <Badge size="sm" variant={latest.status === "CONSUMED" ? "accent" : "neutral"}>
                {t(`timeUpgrades.reasons.${latest.reason}`)}
              </Badge>
              {latest.notification && (
                <Badge
                  size="sm"
                  variant={
                    latest.notification.status === "FAILED"
                      ? "error"
                      : latest.notification.status === "SENT"
                        ? "accent"
                        : "warning"
                  }
                >
                  {t(`timeUpgrades.notification.${latest.notification.status}`)}
                </Badge>
              )}
              {!latest.consistent && (
                <Badge size="sm" variant="warning">
                  {t("timeUpgrades.changes.modifiedAfterUpgrade")}
                </Badge>
              )}
            </div>

            <Text variant="body">
              {t("timeUpgrades.changes.timeShift", {
                original: fmt.formatTime(latest.originalStartTime),
                current: fmt.formatTime(latest.currentStartTime),
              })}
            </Text>

            {latestReason && (
              <Text variant="caption" color="secondary">
                {t("timeUpgrades.changes.detailReason", { reason: latestReason })}
              </Text>
            )}
          </Stack>
        )}

        {events.length > 0 && (
          <Stack gap="xs">
            <Text variant="caption" color="secondary">
              {t("timeUpgrades.details.eventHistory")}
            </Text>
            <ul className={styles.eventList}>
              {events.map((event) => (
                <li key={event.id} className={styles.eventItem}>
                  <Text variant="caption" color="primary" as="div">
                    {event.actorId === "time-upgrade"
                      ? t("timeUpgrades.details.eventMovedBySystem")
                      : eventWord(event.kind, t)}{" "}
                    · {fmt.formatInstant(event.createdAt, EVENT_TIME)}
                  </Text>
                </li>
              ))}
            </ul>
          </Stack>
        )}
      </Stack>
    </section>
  );
}
