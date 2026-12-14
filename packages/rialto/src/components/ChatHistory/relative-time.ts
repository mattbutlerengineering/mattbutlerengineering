const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long ago `then` was, in words for `locale` ("now", "5 minutes ago", "yesterday"). */
export function formatRelativeTime(then: number, now: number, locale: string | undefined): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const ago = Math.max(0, now - then);
  if (ago < MINUTE) return rtf.format(0, "second");
  if (ago < HOUR) return rtf.format(-Math.floor(ago / MINUTE), "minute");
  if (ago < DAY) return rtf.format(-Math.floor(ago / HOUR), "hour");
  if (ago < 7 * DAY) return rtf.format(-Math.floor(ago / DAY), "day");
  if (ago < 30 * DAY) return rtf.format(-Math.floor(ago / (7 * DAY)), "week");
  if (ago < 365 * DAY) return rtf.format(-Math.floor(ago / (30 * DAY)), "month");
  return rtf.format(-Math.floor(ago / (365 * DAY)), "year");
}
