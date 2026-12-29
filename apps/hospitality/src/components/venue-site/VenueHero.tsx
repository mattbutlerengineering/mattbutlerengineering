import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Heading, Text } from "@mattbutlerengineering/rialto";
import type { OperatingHours, VenueProfile } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { directionsUrl } from "./directionsUrl.js";
import {
  getLocalDate,
  getLocalWeekday,
  getOpenStatus,
  wallTime,
  type DateOverrides,
} from "./openNow.js";
import styles from "./VenueHero.module.css";

const WEEK = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export interface VenueHeroProps {
  name: string;
  profile?: VenueProfile;
  operatingHours: OperatingHours | null;
  ianaTimezone: string;
  /**
   * The hours each date really has, which win over the weekly ones. Null while they are not known:
   * nothing is said about today, since the venue may be closed on a day the week says open.
   */
  dateOverrides?: DateOverrides | null;
  /** Clock for the open-now chip; tests pin it. */
  now?: Date;
}

/**
 * Guest-facing venue details above the booking widget: who the venue is, whether it is open,
 * when, and how to get there. Every piece renders only when the venue has the data, so a venue
 * with an empty profile shows exactly what it showed before (plus hours, once it has them).
 */
export function VenueHero({
  profile,
  name,
  operatingHours,
  ianaTimezone,
  dateOverrides = {},
  now,
}: VenueHeroProps) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(() => now ?? new Date());
  const [hoursExpanded, setHoursExpanded] = useState(false);
  const hoursListId = useId();
  const headingId = useId();
  // A pinned `now` (tests) stays fixed; otherwise keep the open-now chip honest on a long-lived tab.
  useEffect(() => {
    if (now) return;
    const refresh = () => setTick(new Date());
    // Background tabs throttle timers, so also refresh the moment the guest comes back.
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const id = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [now]);
  const clock = now ?? tick;
  const format = useVenueFormat({ ianaTimezone, currencyCode: "USD" });

  const hasHours = operatingHours !== null && WEEK.some((day) => operatingHours[day] !== undefined);
  const identity = [
    profile?.type ? t(`publicBooking.venue.types.${profile.type}`) : null,
    ...(profile?.cuisines ?? []),
  ].filter((part): part is string => Boolean(part));
  const description = profile?.description;
  const address = profile?.address;
  const website = profile?.website;

  if (identity.length === 0 && !description && !hasHours && !address && !website) return null;

  let status: string | null = null;
  if (hasHours && dateOverrides) {
    const open = getOpenStatus(operatingHours, ianaTimezone, clock, dateOverrides);
    if (open.state === "open") {
      status = t("publicBooking.venue.status.open", {
        time: format.formatLocalTime(open.closesAt),
      });
    } else if (open.nextOpen) {
      const time = format.formatLocalTime(open.nextOpen.time);
      status =
        open.nextOpen.daysAhead === 0
          ? t("publicBooking.venue.status.opensToday", { time })
          : open.nextOpen.daysAhead === 1
            ? t("publicBooking.venue.status.opensTomorrow", { time })
            : t("publicBooking.venue.status.opensOn", {
                weekday: t(`publicBooking.venue.weekdays.${open.nextOpen.day}`),
                time,
              });
    } else {
      status = t("publicBooking.venue.status.closed");
    }
  }

  let todayHoursText: string | null = null;
  if (hasHours && dateOverrides) {
    const today = getLocalWeekday(clock, ianaTimezone);
    if (today) {
      const todaySchedule = operatingHours[today];
      const date = getLocalDate(clock, ianaTimezone);
      const weekly =
        todaySchedule && todaySchedule.closed !== true
          ? [{ open: todaySchedule.open, close: todaySchedule.close }]
          : [];
      const real = date === null ? undefined : dateOverrides[date];
      const hoursToday =
        real?.map(({ from, to }) => ({ open: wallTime(from), close: wallTime(to) })) ?? weekly;
      todayHoursText =
        hoursToday.length === 0
          ? t("publicBooking.venue.closed")
          : hoursToday
              .map(
                ({ open, close }) =>
                  `${format.formatLocalTime(open)} – ${format.formatLocalTime(close)}`
              )
              .join(", ");
    }
  }

  return (
    <section className={styles.hero} data-testid="venue-hero" aria-labelledby={headingId}>
      <Heading level={2} size={5} id={headingId}>
        {t("publicBooking.venue.beforeYouGo")}
      </Heading>
      {identity.length > 0 ? (
        <Text variant="body" color="secondary">
          {identity.join(" · ")}
        </Text>
      ) : null}
      {description ? <Text variant="body">{description}</Text> : null}

      {hasHours ? (
        <div className={styles.hoursBlock}>
          <div className={styles.hoursSummaryBar}>
            <div className={styles.hoursSummaryText}>
              {status ? <Text className={styles.status}>{status}</Text> : null}
              {todayHoursText ? (
                <Text variant="caption" color="secondary" data-testid="venue-today-hours">
                  {t("publicBooking.venue.todayHours", { hours: todayHoursText })}
                </Text>
              ) : null}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={hoursExpanded}
              aria-controls={hoursExpanded ? hoursListId : undefined}
              onClick={() => setHoursExpanded((prev) => !prev)}
            >
              {hoursExpanded
                ? t("publicBooking.venue.hideHours")
                : t("publicBooking.venue.showAllHours")}
            </Button>
          </div>
          {hoursExpanded ? (
            <ul
              id={hoursListId}
              className={styles.hours}
              aria-label={t("publicBooking.venue.hours")}
            >
              {WEEK.map((day) => {
                const d = operatingHours[day];
                const closed = !d || d.closed === true;
                return (
                  <li key={day} className={styles.hoursRow}>
                    <Text>{t(`publicBooking.venue.weekdays.${day}`)}</Text>
                    <Text>
                      {closed
                        ? t("publicBooking.venue.closed")
                        : `${format.formatLocalTime(d.open)} – ${format.formatLocalTime(d.close)}`}
                    </Text>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      {address || website ? (
        <div className={styles.links}>
          {address ? (
            <a
              className={styles.link}
              href={directionsUrl(address)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("publicBooking.venue.directionsLabel", { venue: name })}
            >
              {t("publicBooking.venue.directions")}
            </a>
          ) : null}
          {website ? (
            <a className={styles.link} href={website} target="_blank" rel="noopener noreferrer">
              {t("publicBooking.venue.website")}
            </a>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
