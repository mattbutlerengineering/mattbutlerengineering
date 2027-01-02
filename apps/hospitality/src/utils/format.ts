/**
 * Shared date, time, and currency formatters for hospitality components.
 * All formatters are pure functions — no side effects, no global state.
 */

const LOCALE = "en-US";

/**
 * Every formatter takes an explicit BCP-47 `locale` (default en-US). Currency and
 * time zone always come from the venue; locale only picks the notation.
 */

const warnedZones = new Set<string>();
const validZones = new Set<string>();
const formatters = new Map<string, Intl.DateTimeFormat>();
const fixedDateFormatters = new Map<string, Intl.DateTimeFormat>();
const numberFormatters = new Map<string, Intl.NumberFormat>();
const displayNamesCache = new Map<string, Intl.DisplayNames>();
const listFormatters = new Map<string, Intl.ListFormat>();
const minorUnitsCache = new Map<string, number>();
const currencySymbolCache = new Map<string, string>();
const canonicalZoneCache = new Map<string, string>();

function cachedDateTimeFormat(
  key: string,
  locale: string,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  let formatter = fixedDateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    fixedDateFormatters.set(key, formatter);
  }
  return formatter;
}

function formatUtcCalendarDate(
  dateStr: string,
  locale: string,
  kind: string,
  options: Intl.DateTimeFormatOptions
): string {
  const date = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  return cachedDateTimeFormat(`${kind}\0${locale}`, locale, {
    ...options,
    timeZone: "UTC",
  }).format(date);
}

function defaultReport(timeZone: string): void {
  console.warn(`Invalid IANA time zone "${timeZone}"; falling back to the device zone.`);
}

/**
 * Return `timeZone` if it is a valid IANA zone, else `undefined` (device zone),
 * reporting each bad value once.
 */
export function resolveTimeZone(
  timeZone: string | undefined,
  report: (timeZone: string) => void = defaultReport
): string | undefined {
  if (!timeZone) return undefined;
  if (validZones.has(timeZone)) return timeZone;
  try {
    new Intl.DateTimeFormat(LOCALE, { timeZone });
    validZones.add(timeZone);
    return timeZone;
  } catch {
    if (!warnedZones.has(timeZone)) {
      warnedZones.add(timeZone);
      report(timeZone);
    }
    return undefined;
  }
}

/** Test seam: forget which bad zones were already reported. */
export function resetTimeZoneReports(): void {
  warnedZones.clear();
}

/**
 * Format a YYYY-MM-DD date string as "Weekday, Month Day" (no year).
 * Appends T00:00:00 before constructing the Date to avoid UTC-offset date shifts.
 *
 * Used by: TimeSlotPicker, GuestDetailsForm
 */
export function formatLongDate(dateStr: string, locale: string = LOCALE): string {
  return formatUtcCalendarDate(dateStr, locale, "longDate", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

/**
 * Format a YYYY-MM-DD date string as "Weekday, Month Day, Year".
 * Appends T00:00:00 before constructing the Date to avoid UTC-offset date shifts.
 *
 * Used by: ConfirmationView
 */
export function formatLongDateWithYear(dateStr: string, locale: string = LOCALE): string {
  return formatUtcCalendarDate(dateStr, locale, "longDateWithYear", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Format a YYYY-MM-DD date string as "Weekday, Mon Day" (e.g. "Tuesday, Sep 3") — the
 * service-night label ux.md uses in empty states and load announcements.
 * Appends T00:00:00 before constructing the Date to avoid UTC-offset date shifts.
 *
 * Used by: BriefingPage, ReservationsPage
 */
export function formatServiceDate(dateStr: string, locale: string = LOCALE): string {
  return formatUtcCalendarDate(dateStr, locale, "serviceDate", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

/**
 * Format any instant with caller-chosen `Intl` fields. `timeZone` (a venue's IANA zone)
 * pins the clock; absent or invalid falls back to the device zone. The one door for
 * display dates/times outside the fixed shapes above — components never call `Intl` or
 * `toLocale*String` themselves.
 */
export function formatInstant(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions,
  locale: string = LOCALE,
  timeZone?: string
): string {
  const date = new Date(value);
  // `Intl` throws on an invalid date where `toLocale*String` printed "Invalid Date"; a
  // malformed SSE/API timestamp must degrade to a bad label, not crash the handler.
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  const zone = resolveTimeZone(timeZone);
  const key = JSON.stringify([locale, zone, options]);
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: zone });
    formatters.set(key, formatter);
  }
  return formatter.format(date);
}

/**
 * Format a calendar date (`YYYY-MM-DD`, or an ISO string for that day's UTC midnight) with
 * caller-chosen fields. A date is not an instant, so it is pinned to UTC and prints the
 * same day in every device and venue zone.
 */
export function formatCalendarDate(
  dateStr: string,
  options: Intl.DateTimeFormatOptions,
  locale: string = LOCALE
): string {
  return formatInstant(`${dateStr.slice(0, 10)}T00:00:00Z`, options, locale, "UTC");
}

/**
 * Format an ISO datetime string as time with minutes (e.g. "2:30 PM" in en-US), in the
 * viewer's device timezone. Staff screens use the venue-zone `formatTimeIn` (via
 * `useVenueFormat`) instead; this is the fallback when no venue zone is known.
 *
 * Used by: TimeSlotPicker, GuestDetailsForm, ConfirmationView,
 *          TimelineMobileView, ReservationBlock
 */
export function formatTime(isoString: string, locale: string = LOCALE): string {
  return new Date(isoString).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Format an ISO datetime string as 12-hour time with minutes, in the given
 * IANA timezone (e.g. "2:30 PM"). Sibling to `formatTime`, which uses the
 * viewer's device timezone — use this wherever the *venue's* clock is what
 * matters: booking flows (#4976) and, through `useVenueFormat`, staff screens.
 *
 * Used by: TimeSlotPicker, TimeSlotListbox, GuestDetailsForm, ConfirmationView
 */
export function formatTimeIn(isoString: string, timeZone: string, locale: string = LOCALE): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  const zone = resolveTimeZone(timeZone);
  if (!zone) {
    return date.toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return cachedDateTimeFormat(`timeIn\0${locale}\0${zone}`, locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  }).format(date);
}

/**
 * Format a venue-local "HH:MM" wall-clock string as 12-hour time with minutes
 * (e.g. "17:00" → "5:00 PM"). The value is a wall-clock, not an instant, so it
 * is pinned to UTC and formats identically on every machine.
 *
 * Used by: formatVenueOpenLabel
 */
export function formatLocalTime(hhmm: string, locale: string = LOCALE): string {
  const [hours = 0, minutes = 0] = hhmm.split(":").map(Number);
  const date = new Date(Date.UTC(1970, 0, 1, hours, minutes));
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  return cachedDateTimeFormat(`localTime\0${locale}`, locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(date);
}

/**
 * Compact venue-local wall clock for dense tables: "10:45a" in a 12-hour locale,
 * "10:45" in a 24-hour one. Same UTC pin as `formatLocalTime`.
 */
export function formatCompactLocalTime(hhmm: string, locale: string = LOCALE): string {
  const [hours = 0, minutes = 0] = hhmm.split(":").map(Number);
  const date = new Date(Date.UTC(1970, 0, 1, hours, minutes));
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  const parts = cachedDateTimeFormat(`compactLocalTime\0${locale}`, locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "";
  const mins = parts.find((part) => part.type === "minute")?.value ?? "";
  const dayPeriod = parts.find((part) => part.type === "dayPeriod")?.value;
  return dayPeriod
    ? `${hour}:${mins}${dayPeriod.toLowerCase().startsWith("p") ? "p" : "a"}`
    : `${hour}:${mins}`;
}

function wallHourFormatter(locale: string): Intl.DateTimeFormat {
  return cachedDateTimeFormat(`wallHour\0${locale}`, locale, {
    hour: "numeric",
    timeZone: "UTC",
  });
}

/**
 * A whole wall-clock hour with no minutes (18 → "6 PM" in en-US, "18 h" in fr-CA). Pinned
 * to UTC like `formatLocalTime`, so it prints the same on every machine.
 *
 * Used by: BriefingPage time-segment filter labels
 */
export function formatWallHour(hour24: number, locale: string = LOCALE): string {
  return wallHourFormatter(locale).format(new Date(Date.UTC(1970, 0, 1, hour24)));
}

/** Two whole wall-clock hours as one range, collapsing a shared day period (18, 21 → "6–9 PM"). */
export function formatWallHourRange(
  fromHour24: number,
  toHour24: number,
  locale: string = LOCALE
): string {
  return wallHourFormatter(locale).formatRange(
    new Date(Date.UTC(1970, 0, 1, fromHour24)),
    new Date(Date.UTC(1970, 0, 1, toHour24))
  );
}

/**
 * Digits after the decimal point for a currency's minor unit (USD/CAD 2, JPY/KRW 0,
 * KWD 3), from the runtime's ISO 4217 data. Stripe amounts are in this minor unit.
 */
export function currencyMinorUnits(currency: string): number {
  const code = currency.toUpperCase();
  const cached = minorUnitsCache.get(code);
  if (cached !== undefined) return cached;
  const digits = new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency: code,
  }).resolvedOptions().maximumFractionDigits as number;
  minorUnitsCache.set(code, digits);
  return digits;
}

/** The currency's narrow symbol in `locale` ("$", "¥"). */
export function currencySymbol(currency: string, locale: string = LOCALE): string {
  const code = currency.toUpperCase();
  const key = `${locale}\0${code}`;
  const cached = currencySymbolCache.get(key);
  if (cached !== undefined) return cached;
  const parts = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: code,
    currencyDisplay: "narrowSymbol",
  }).formatToParts(0);
  const symbol = parts.find((part) => part.type === "currency")?.value ?? code;
  currencySymbolCache.set(key, symbol);
  return symbol;
}

/** A major-unit amount typed by staff ("25", "2500") as the currency's integer minor units. */
export function majorToMinorUnits(amount: number, currency: string): number {
  return Math.round(amount * 10 ** currencyMinorUnits(currency));
}

/**
 * Format an amount in a currency's minor units (cents for USD, yen for JPY) as a
 * localized currency string (e.g. "$10.00", "¥2,500"). Currency code is
 * case-insensitive; it will be uppercased internally.
 *
 * Used by: PaymentStep, StaffDepositSection, ConfirmationView
 */
export function formatCurrencyFromCents(
  amountMinor: number,
  currency: string,
  locale: string = LOCALE
): string {
  const code = currency.toUpperCase();
  const key = `cur\0${locale}\0${code}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
    });
    numberFormatters.set(key, formatter);
  }
  return formatter.format(amountMinor / 10 ** currencyMinorUnits(code));
}

/**
 * A currency's display name in `locale` ("US Dollar", "peso mexicano"). Falls back to the ISO code
 * when the runtime has no name for it. Display-only — never use it for amounts.
 */
export function formatCurrencyName(currency: string, locale: string = LOCALE): string {
  const code = currency.toUpperCase();
  let names = displayNamesCache.get(locale);
  if (!names) {
    names = new Intl.DisplayNames(locale, { type: "currency" });
    displayNamesCache.set(locale, names);
  }
  return names.of(code) ?? code;
}

/** A whole count in the locale's digits and grouping (1,284 / 1 284). */
export function formatCount(count: number, locale: string = LOCALE): string {
  const key = `num\0${locale}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale);
    numberFormatters.set(key, formatter);
  }
  return formatter.format(count);
}

/** A whole percentage, 0 to 100, in the locale's own form (25% / 25 %). */
export function formatPercent(percent: number, locale: string = LOCALE): string {
  const key = `percent\0${locale}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { style: "unit", unit: "percent" });
    numberFormatters.set(key, formatter);
  }
  return formatter.format(percent);
}

/** An average rating to one decimal in the locale's digits (4.2 / 4,2). */
export function formatRating(rating: number, locale: string = LOCALE): string {
  const key = `rating\0${locale}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    numberFormatters.set(key, formatter);
  }
  return formatter.format(rating);
}

/**
 * Format a YYYY-MM-DD date string in the locale's numeric short form
 * (en-US "03/15/2024", en-GB "15/03/2024").
 */
export function formatShortDate(dateStr: string, locale: string = LOCALE): string {
  return formatUtcCalendarDate(dateStr, locale, "shortDate", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

/**
 * The header over an hour column: "7 PM" in en-US, "19 h" in fr-CA. `compact` keeps only the hour
 * digits for the narrow phone grid. A wall-clock hour carries no zone, so it is formatted on a
 * fixed UTC instant — never shifted by the viewer's or the venue's offset.
 */
export function formatHourLabel(hour: number, locale: string, compact: boolean): string {
  const formatter = wallHourFormatter(locale);
  const instant = new Date(Date.UTC(1970, 0, 1, hour));
  if (!compact) return formatter.format(instant);
  return formatter.formatToParts(instant).find((part) => part.type === "hour")?.value ?? "";
}

/** The device's IANA zone, or "" when the runtime cannot say. */
export function deviceTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
}

/** A zone's generic name in the viewer's language ("Pacific Time"). */
export function formatTimeZoneName(at: Date, timeZone: string, locale: string): string {
  const parts = cachedDateTimeFormat(`tzName\0${locale}\0${timeZone}`, locale, {
    timeZone,
    timeZoneName: "longGeneric",
  }).formatToParts(at);
  return parts.find((part) => part.type === "timeZoneName")?.value ?? timeZone;
}

/** The zone's canonical IANA name, so aliases ("US/Eastern") match; unknown zones stay as given. */
function canonicalTimeZone(timeZone: string): string {
  const cached = canonicalZoneCache.get(timeZone);
  if (cached !== undefined) return cached;
  let canonical: string;
  try {
    canonical = new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone;
  } catch {
    canonical = timeZone;
  }
  canonicalZoneCache.set(timeZone, canonical);
  return canonical;
}

/** Whether two IANA zone names are the same zone, aliases included. */
export function sameTimeZone(a: string, b: string): boolean {
  return canonicalTimeZone(a) === canonicalTimeZone(b);
}

const MINUTE_MS = 60_000;

/**
 * "2 hr 15 min" in `locale`: whole hours and minutes of `ms` (floored, sign ignored), through
 * `Intl` so units and spacing follow the guest's language. Under a minute reads "0 min".
 */
export function formatDurationLabel(ms: number, locale: string): string {
  const totalMinutes = Math.floor(Math.abs(ms) / MINUTE_MS);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const unit = (value: number, name: "hour" | "minute"): string => {
    const key = `unit\0${locale}\0${name}`;
    let formatter = numberFormatters.get(key);
    if (!formatter) {
      formatter = new Intl.NumberFormat(locale, {
        style: "unit",
        unit: name,
        unitDisplay: "short",
      });
      numberFormatters.set(key, formatter);
    }
    return formatter.format(value);
  };
  const parts = [
    ...(hours > 0 ? [unit(hours, "hour")] : []),
    ...(minutes > 0 || hours === 0 ? [unit(minutes, "minute")] : []),
  ];
  let listFormatter = listFormatters.get(locale);
  if (!listFormatter) {
    listFormatter = new Intl.ListFormat(locale, { type: "unit", style: "narrow" });
    listFormatters.set(locale, listFormatter);
  }
  return listFormatter.format(parts);
}

/** Localized relative timestamp ("5 minutes ago", "yesterday") for activity feeds. */
export function formatRelativeTime(iso: string, now: Date, locale: string = LOCALE): string {
  const diffSec = Math.round((now.getTime() - Date.parse(iso)) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (Math.abs(diffSec) < 60) return rtf.format(-Math.max(0, diffSec), "second");
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return rtf.format(-diffMin, "minute");
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return rtf.format(-diffHr, "hour");
  const diffDay = Math.round(diffHr / 24);
  return rtf.format(-diffDay, "day");
}
