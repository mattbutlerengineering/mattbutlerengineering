import type { OverflowSiblingAvailability } from "@mbe/types";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { useTranslation } from "react-i18next";
import { appUrl } from "../../lib/host-brand.js";
import { formatLocalTime, formatTimeIn, formatTimeZoneName } from "../../utils/format.js";
import styles from "./SisterVenueOverflow.module.css";

export interface SisterVenueOverflowProps {
  /** Open sister-venue slots returned by the public overflow API (#13701). */
  siblings: OverflowSiblingAvailability[];
  /** Requested booking date (YYYY-MM-DD). */
  date: string;
  /** Requested party size. */
  partySize: number;
}

const HAS_EXPLICIT_OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_LOCAL_ISO_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/;

function formatOverflowSlotTime(slotTime: string, ianaTimezone: string, locale: string): string {
  if (HAS_EXPLICIT_OFFSET_RE.test(slotTime)) {
    return formatTimeIn(slotTime, ianaTimezone, locale);
  }
  const naive = NAIVE_LOCAL_ISO_RE.exec(slotTime);
  if (naive?.[2]) {
    return formatLocalTime(naive[2], locale);
  }
  return formatTimeIn(slotTime, ianaTimezone, locale);
}

function zoneAnchorInstant(slots: readonly string[], date: string): Date {
  const withOffset = slots.find((slot) => HAS_EXPLICIT_OFFSET_RE.test(slot));
  if (withOffset) {
    const parsed = new Date(withOffset);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const fallback = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(fallback.getTime()) ? new Date() : fallback;
}

function buildOverflowBookingUrl(params: {
  siblingSlug: string;
  date: string;
  partySize: number;
  time: string;
}): string {
  const query = new URLSearchParams({
    date: params.date,
    partySize: String(params.partySize),
    time: params.time,
    source: "group_overflow",
  });
  return appUrl(`/book/${encodeURIComponent(params.siblingSlug)}?${query.toString()}`);
}

/**
 * Displays live open slots at sister venues when the primary venue is sold out
 * (#13702). Each slot links directly to `/book/:siblingSlug` with prefilled
 * `date`, `partySize`, `time`, and `source=group_overflow`.
 */
export function SisterVenueOverflow({ siblings, date, partySize }: SisterVenueOverflowProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || "en-US";
  const nonEmptySiblings = siblings.filter((sibling) => sibling.slots.length > 0);

  if (nonEmptySiblings.length === 0) return null;

  return (
    <section
      className={styles.container}
      aria-labelledby="sister-venue-overflow-heading"
      data-testid="sister-venue-overflow"
    >
      <div className={styles.header}>
        <Heading id="sister-venue-overflow-heading" level={4} className={styles.heading}>
          {t("bookingWidget.overflow.heading")}
        </Heading>
        <Text variant="caption" color="secondary">
          {t("bookingWidget.overflow.description")}
        </Text>
      </div>

      <div className={styles.venueList}>
        {nonEmptySiblings.map((sibling) => {
          const headingId = `sister-venue-overflow-${sibling.slug}`;
          const anchor = zoneAnchorInstant(sibling.slots, date);
          const zoneName = formatTimeZoneName(anchor, sibling.ianaTimezone, locale);

          return (
            <section key={sibling.slug} className={styles.card} aria-labelledby={headingId}>
              <div className={styles.cardHeader}>
                <Heading id={headingId} level={5} className={styles.venueName}>
                  {sibling.name}
                </Heading>
                <Text variant="caption" color="secondary">
                  {t("bookingWidget.overflow.localTime", { zone: zoneName })}
                </Text>
              </div>

              <div className={styles.slotGrid}>
                {sibling.slots.map((slotTime) => {
                  const formattedTime = formatOverflowSlotTime(
                    slotTime,
                    sibling.ianaTimezone,
                    locale
                  );
                  const href = buildOverflowBookingUrl({
                    siblingSlug: sibling.slug,
                    date,
                    partySize,
                    time: slotTime,
                  });
                  return (
                    <a
                      key={slotTime}
                      href={href}
                      className={styles.slotLink}
                      aria-label={t("bookingWidget.overflow.slotAriaLabel", {
                        venue: sibling.name,
                        time: formattedTime,
                        zone: zoneName,
                      })}
                    >
                      {formattedTime}
                    </a>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
