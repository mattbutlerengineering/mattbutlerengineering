/** Venue-local civil date and minute helpers for slot timestamps, shared by public availability routes. */
const MS_PER_DAY = 86_400_000;
const HAS_EXPLICIT_OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_LOCAL_ISO_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;

const localDateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

function getLocalDateTimeFormatter(ianaTimezone: string): Intl.DateTimeFormat {
  let formatter = localDateTimeFormatters.get(ianaTimezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: ianaTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    localDateTimeFormatters.set(ianaTimezone, formatter);
  }
  return formatter;
}

/** Resolves a slot timestamp (UTC ISO or naive venue-local ISO) to its venue-local civil date and minute. */
export function slotLocalDateAndMinute(
  slotTime: string,
  ianaTimezone: string
): { date: string; minute: number } | null {
  if (HAS_EXPLICIT_OFFSET_RE.test(slotTime)) {
    const instant = new Date(slotTime);
    if (Number.isNaN(instant.getTime())) return null;
    const parts = getLocalDateTimeFormatter(ianaTimezone).formatToParts(instant);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    const minute = Number(parts.find((p) => p.type === "minute")?.value);
    if (!year || !month || !day || Number.isNaN(hour) || Number.isNaN(minute)) return null;
    return { date: `${year}-${month}-${day}`, minute: hour * 60 + minute };
  }
  const match = NAIVE_LOCAL_ISO_RE.exec(slotTime);
  if (!match) return null;
  const [, date, hh, mm] = match;
  return { date: date!, minute: Number(hh) * 60 + Number(mm) };
}

export function civilDayOffset(targetDate: string, baseDate: string): number {
  const targetMs = Date.parse(`${targetDate}T00:00:00.000Z`);
  const baseMs = Date.parse(`${baseDate}T00:00:00.000Z`);
  return Math.round((targetMs - baseMs) / MS_PER_DAY);
}
