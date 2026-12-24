const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/**
 * Formats a date as a human-readable relative time string using Intl.RelativeTimeFormat.
 * Examples: "2 seconds ago", "5 minutes ago", "3 hours ago", "3 days ago"
 */
export function relativeTime(date: Date): string {
  const timestamp = date.getTime();
  if (!Number.isFinite(timestamp)) return "Unknown";
  const diffMs = timestamp - Date.now();
  const diffSecs = Math.round(diffMs / 1000);
  if (Math.abs(diffSecs) < 60) return rtf.format(diffSecs, "second");
  const diffMins = Math.round(diffSecs / 60);
  if (Math.abs(diffMins) < 60) return rtf.format(diffMins, "minute");
  const diffHours = Math.round(diffMins / 60);
  if (Math.abs(diffHours) < 24) return rtf.format(diffHours, "hour");
  const diffDays = Math.round(diffHours / 24);
  return rtf.format(diffDays, "day");
}
