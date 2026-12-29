/**
 * Pure, client-side RFC 5545 (.ics) calendar file builder for reservation
 * confirmations. No side effects, no global state.
 *
 * Scope note: this builder omits the IANA VTIMEZONE block. Most calendar
 * clients (Google, Apple, Outlook) resolve well-known TZIDs (e.g.
 * "America/New_York") without one; a full VTIMEZONE block is unnecessary
 * for the common case this feature targets.
 */
import type { TFunction } from "i18next";
import type { Reservation, PublicVenueConfig } from "@mbe/types";
import type { ManagedVenueAddress } from "@mbe/api-client";
import { venueNameAndAddress } from "./directions-url.js";

const MAX_LINE_OCTETS = 75;
const CRLF = "\r\n";

/**
 * Minimal reservation/venue shapes this module actually reads. Narrower than
 * the full `Reservation`/`PublicVenueConfig` so guest-facing manage-token
 * views (which withhold most `Reservation` fields, e.g. `ManagedReservation`
 * in `@mbe/api-client`) can build a calendar file too, without widening what
 * the public manage endpoint returns.
 */
export type IcsReservation = Pick<Reservation, "id" | "startTime" | "endTime" | "partySize">;
export type IcsVenue = Pick<PublicVenueConfig, "name" | "ianaTimezone"> & {
  /** Postal address, when the venue has one: a calendar entry's tap-for-directions. */
  address?: ManagedVenueAddress;
};

// TextEncoder/TextDecoder (not Buffer) — this module runs in the browser.
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

export interface BuildReservationIcsOptions {
  /** Guest-facing cancellation/manage-reservation link, included in DESCRIPTION. */
  cancellationUrl?: string;
  /** Clock used for DTSTAMP. Defaults to `new Date()`. Pass explicitly for deterministic output. */
  now?: Date;
  /**
   * Calendar UID. Defaults to `${reservation.id}@mbe`, the one the emailed calendar files use
   * (reservations service, `notifications/ical.ts`), so an emailed change updates this entry.
   */
  uid?: string;
}

/**
 * Escape RFC 5545 TEXT value special characters: backslash, semicolon,
 * comma, and newlines. Backslash must be escaped first so subsequent
 * escapes are not double-escaped.
 */
function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** True if `byte` is a UTF-8 continuation byte (10xxxxxx). */
function isContinuationByte(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

/**
 * Fold a single logical content line per RFC 5545 §3.1: split into
 * <=75-octet physical lines joined by CRLF + a single leading space,
 * never splitting a multi-byte UTF-8 codepoint across the boundary.
 */
function foldLine(line: string): string {
  const bytes = textEncoder.encode(line);
  if (bytes.length <= MAX_LINE_OCTETS) {
    return line;
  }

  const segments: string[] = [];
  let start = 0;
  let limit = MAX_LINE_OCTETS;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    while (end > start && end < bytes.length && isContinuationByte(bytes[end] as number)) {
      end -= 1;
    }
    segments.push(textDecoder.decode(bytes.subarray(start, end)));
    start = end;
    // Continuation lines carry a 1-octet leading space, so they get 1 fewer content octet.
    limit = MAX_LINE_OCTETS - 1;
  }
  return segments.join(CRLF + " ");
}

function formatIcsUtcTimestamp(date: Date): string {
  const iso = date.toISOString(); // e.g. 2026-01-10T12:00:00.000Z
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

/**
 * Convert a UTC ISO instant to `YYYYMMDDTHHMMSS` in the given IANA
 * timezone's local wall-clock time (no trailing Z — paired with a
 * DTSTART/DTEND `TZID` param).
 *
 * Exported for reuse by calendarLinks.ts — Google Calendar's `dates=` deep-link
 * param uses this exact same local wall-clock format.
 */
export function formatIcsLocalDateTime(isoInstant: string, timeZone: string): string {
  const date = new Date(isoInstant);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}T${get("hour")}${get("minute")}${get("second")}`;
}

/** The calendar entry's title and text, in the guest's language; the web calendar links share it. */
export function calendarEntryText(
  reservation: Pick<IcsReservation, "partySize">,
  venue: Pick<IcsVenue, "name">,
  t: TFunction,
  cancellationUrl?: string
): { title: string; description: string } {
  const partyLine = t("bookingWidget.calendar.entryParty", { count: reservation.partySize });
  return {
    title: t("bookingWidget.calendar.entryTitle", { venue: venue.name }),
    description: cancellationUrl
      ? `${partyLine} ${t("bookingWidget.calendar.entryManage", { url: cancellationUrl })}`
      : partyLine,
  };
}

/**
 * Build an RFC 5545 VCALENDAR/VEVENT .ics string for a reservation.
 * Pure function — deterministic for a given `now`/`uid`.
 */
export function buildReservationIcs(
  reservation: IcsReservation,
  venue: IcsVenue,
  t: TFunction,
  opts: BuildReservationIcsOptions = {}
): string {
  const now = opts.now ?? new Date();
  const uid = opts.uid ?? `${reservation.id}@mbe`;
  const tzid = venue.ianaTimezone;
  const { title, description } = calendarEntryText(reservation, venue, t, opts.cancellationUrl);

  const properties = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//mattbutlerengineering//hospitality//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(uid)}`,
    `DTSTAMP:${formatIcsUtcTimestamp(now)}`,
    `DTSTART;TZID=${tzid}:${formatIcsLocalDateTime(reservation.startTime, tzid)}`,
    `DTEND;TZID=${tzid}:${formatIcsLocalDateTime(reservation.endTime, tzid)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `LOCATION:${escapeIcsText(venueNameAndAddress(venue.name, venue.address))}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return properties.map(foldLine).join(CRLF);
}

/** Triggers a same-tab download of an .ics file's text content — no server round-trip. */
export function downloadIcsFile(icsContent: string, filename: string): void {
  const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // The browser's download manager reads the blob's bytes a moment after
  // `click()` returns, not before — revoking synchronously can lose the
  // only reference to the data and produce an empty/broken file.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
