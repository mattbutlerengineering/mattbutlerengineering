import type { GuestRiskMessages, ReservationStatusMessages } from "../i18n/messages";

/** A Badge tone for a status or risk word. */
export type VocabularyTone = "neutral" | "success" | "warning" | "error";

export type ReservationStatusKey = keyof ReservationStatusMessages;
export type GuestRiskKey = keyof GuestRiskMessages;

/** A raw tool value resolved to its locale key (undefined when unknown) and Badge tone. */
export interface Resolved<K extends string> {
  readonly key: K | undefined;
  readonly tone: VocabularyTone;
}

/**
 * Tones copied from the hospitality dashboard (`STATUS_BADGE_VARIANT`):
 * pending warning, confirmed success, cancelled and no-show error, completed
 * neutral. The dashboard gives seated no tone, so it stays neutral.
 */
const STATUS: Readonly<Record<string, Resolved<ReservationStatusKey>>> = {
  PENDING: { key: "pending", tone: "warning" },
  CONFIRMED: { key: "confirmed", tone: "success" },
  CANCELLED: { key: "cancelled", tone: "error" },
  COMPLETED: { key: "completed", tone: "neutral" },
  NO_SHOW: { key: "noShow", tone: "error" },
  SEATED: { key: "seated", tone: "neutral" },
};

/** Tones copied from the dashboard's `getRiskVariant`: risky error, standard warning, trusted neutral. */
const RISK: Readonly<Record<string, Resolved<GuestRiskKey>>> = {
  RISKY: { key: "risky", tone: "error" },
  STANDARD: { key: "standard", tone: "warning" },
  TRUSTED: { key: "trusted", tone: "neutral" },
};

const UNKNOWN = { key: undefined, tone: "neutral" } as const;

/** Trims, upper-cases, and turns runs of spaces and hyphens into `_`, so "No show" and "no-show" read as NO_SHOW. */
function canonical(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
}

/** Resolves a raw reservation status (as a tool or model wrote it). Unknown values give no key; the caller shows the raw string. */
export function normalizeReservationStatus(raw: string): Resolved<ReservationStatusKey> {
  return STATUS[canonical(raw)] ?? UNKNOWN;
}

/** Resolves a raw guest risk score. Unknown values give no key; the caller shows the raw string. */
export function normalizeGuestRisk(raw: string): Resolved<GuestRiskKey> {
  return RISK[canonical(raw)] ?? UNKNOWN;
}

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;

/**
 * A venue-local "YYYY-MM-DD HH:mm" (or ISO "T", optional seconds), which a
 * model may copy from a tool into a row's time text, as a localized short date
 * plus the locale's clock: "Oct 16, 9:26 AM" in en-US. Text with a zone suffix
 * (Z, +02:00), an impossible date, or any other shape is returned unchanged.
 */
function displayDateTime(raw: string, locale: string | undefined): string {
  const match = DATE_TIME.exec(raw);
  if (!match) return raw;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const at = Date.UTC(year, month - 1, day, hour, minute);
  // Date.UTC rolls over impossible dates (month 13, Feb 30), so require month and day to survive.
  const parsed = new Date(at);
  if (parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return raw;
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(at);
}

const CLOCK_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
// A 24-hour clock after a date in words ("Nov 3, 21:15"). An ISO date is left to displayDateTime.
const WORDED_DATE_THEN_CLOCK = /^(?!\d{4}-)(.*[,\s])((?:[01]\d|2[0-3]):[0-5]\d)$/;

function formatClock(hour: number, minute: number, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(Date.UTC(1970, 0, 1, hour, minute));
}

/**
 * A bare 24-hour "HH:mm" (the agent's venue-local `localTime`) in the locale's
 * own clock: "8:30 PM" in en-US, "20 h 30" in fr-CA. A date in words followed by
 * such a clock ("Nov 3, 21:15") keeps its date and gets the same clock. Any other
 * display text, such as an already-formatted "7:30 PM", is returned unchanged.
 */
export function displayClockTime(raw: string, locale: string | undefined): string {
  const match = CLOCK_TIME.exec(raw);
  if (match) return formatClock(Number(match[1] ?? 0), Number(match[2] ?? 0), locale);
  const worded = WORDED_DATE_THEN_CLOCK.exec(raw);
  if (worded) return `${worded[1] ?? ""}${displayClockTime(worded[2] ?? "", locale)}`;
  return displayDateTime(raw, locale);
}
