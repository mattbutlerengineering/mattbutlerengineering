import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import type { OperatingHours, VenueProfile } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { directionsUrl } from "./directionsUrl.js";
import { getOpenStatus } from "./openNow.js";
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
  /** Clock for the open-now chip; tests pin it. */
  now?: Date;
}

/**
 * Guest-facing venue details above the booking widget: who the venue is, whether it is open,
 * when, and how to get there. Every piece renders only when the venue has the data, so a venue
 * with an empty profile shows exactly what it showed before (plus hours, once it has them).
 */
export function VenueHero({ profile, name, operatingHours, ianaTimezone, now }: VenueHeroProps) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(() => now ?? new Date());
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
  if (hasHours) {
    const open = getOpenStatus(operatingHours, ianaTimezone, clock);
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

  return (
    <section className={styles.hero} data-testid="venue-hero">
      {identity.length > 0 ? (
        <Text variant="body" color="secondary">
          {identity.join(" · ")}
        </Text>
      ) : null}
      {description ? <Text variant="body">{description}</Text> : null}
      {status ? <Text className={styles.status}>{status}</Text> : null}

      {hasHours ? (
        <div>
          <Text as="h2" variant="body" className={styles.hoursHeading}>
            {t("publicBooking.venue.hours")}
          </Text>
          <ul className={styles.hours} aria-label={t("publicBooking.venue.hours")}>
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
