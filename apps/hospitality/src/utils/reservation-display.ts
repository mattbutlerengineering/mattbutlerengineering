import type { ReservationStatus } from "@mbe/types";
import { formatInstant } from "./format.js";

/**
 * Maps a reservation status to the Rialto Badge variant prop.
 * Shared between ReservationsPage and any other consumer that renders
 * a Rialto <Badge> for reservation status.
 */
export const STATUS_BADGE_VARIANT: Record<
  ReservationStatus,
  "warning" | "success" | "error" | "neutral"
> = {
  PENDING: "warning",
  CONFIRMED: "success",
  CANCELLED: "error",
  COMPLETED: "neutral",
  NO_SHOW: "error",
};

/**
 * Formats an ISO datetime string to a localised time display without zero-padded hours
 * (e.g. "6:00 PM" in en-US), matching `formatTime` and `formatTimeIn` across other screens.
 * Used in reservation list rows (ReservationsPage) and phone cards (ReservationCardList).
 */
export function formatReservationTime(
  isoString: string,
  locale?: string,
  timeZone?: string
): string {
  return formatInstant(isoString, { hour: "numeric", minute: "2-digit" }, locale, timeZone);
}

/**
 * The one presence and display rule for a reservation's Special Requests
 * (`notes`). Returns `null` when there is nothing to echo — null, undefined,
 * or empty after `trim()` — so every surface renders no block at all.
 * Otherwise returns the text with its ends trimmed and its interior (spaces,
 * line breaks) untouched. Storage is never trimmed; this is display only.
 */
export function specialRequestsText(notes: string | null | undefined): string | null {
  const text = notes?.trim() ?? "";
  return text === "" ? null : text;
}
