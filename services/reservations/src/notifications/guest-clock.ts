import type { GuestNoticeLocale } from "@mbe/types";
import { closureCatalog } from "./closure-catalogs/index.js";
import { formatVenueLocalTimeWithZone } from "./venue-time.js";

/** A booking time as the guest's language writes it, on the venue's clock. */
export interface GuestClock {
  /** Venue-local YYYY-MM-DD: a time after midnight falls on the next day. */
  date: string;
  /** "7:00 PM", "7:00 pm", "19 h 00" */
  clock: string;
  /** The clock and its zone, so times either side of a clock change differ: "7:00 PM EDT". */
  clockWithZone: string;
}

export function guestClock(
  value: string,
  timezone: string,
  fallbackDate: string,
  locale: GuestNoticeLocale
): GuestClock {
  const when = formatVenueLocalTimeWithZone(value, timezone, fallbackDate, locale);
  const [hour, minute] = when.time.split(":").map(Number) as [number, number];
  const clock = closureCatalog(locale).clock(hour, minute);
  return {
    date: when.date,
    clock,
    clockWithZone: when.timeZoneName ? `${clock} ${when.timeZoneName}` : clock,
  };
}
