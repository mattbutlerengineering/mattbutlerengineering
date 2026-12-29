import { resolveGuestNoticeLocale } from "@mbe/types";
import { bookingCatalog } from "./booking-catalogs/index.js";
import { toVenueLocalTime } from "./venue-time.js";

export interface IcalEventInput {
  reservationId: string;
  date: string;
  startTime: string;
  endTime: string;
  partySize: number;
  guestName: string | null;
  guestEmail: string | null;
  venueName: string;
  venueTimezone: string;
  /** One-line postal address, added to LOCATION so the calendar entry can give directions. */
  venueAddress?: string | null;
  /**
   * Optional deliverable organizer address for calendar invites.
   * Deliberately unset by default — the prior hardcoded `noreply@mbe.dev`
   * domain has no MX record (NXDOMAIN), causing guest RSVPs to bounce (#13714).
   */
  organizerEmail?: string | null;
  sequence?: number;
  /** The language the guest booked in; absent or unsupported means en-US (#14727). */
  locale?: string;
}

export type IcalMethod = "REQUEST" | "CANCEL";

/**
 * Escapes characters with special meaning in RFC 5545 TEXT property values.
 * Prevents a guest-controlled value (name, venue name) from breaking out of
 * its property and injecting a new iCal line (e.g. a rogue METHOD:CANCEL).
 */
export function escapeIcalText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
}

const FORBIDDEN_ICAL_TOKEN_CHARS = /[\r\n;]/;

function assertSafeIcalToken(value: string, fieldName: string): void {
  if (FORBIDDEN_ICAL_TOKEN_CHARS.test(value)) {
    throw new Error(`Invalid ${fieldName}: must not contain CR, LF, or ";"`);
  }
}

export function generateBookingIcal(input: IcalEventInput, method: IcalMethod): string {
  assertSafeIcalToken(input.venueTimezone, "venueTimezone");
  if (input.guestEmail) assertSafeIcalToken(input.guestEmail, "guestEmail");
  if (input.organizerEmail) assertSafeIcalToken(input.organizerEmail, "organizerEmail");

  const uid = `${input.reservationId}@mbe`;
  const sequence = input.sequence ?? 0;
  const now = formatIcalDate(new Date());

  // Instants go out as UTC ("Z") so no VTIMEZONE block is needed; a bare
  // HH:MM keeps the TZID form.
  const dtstart = icalDateTimeLine("DTSTART", input.startTime, input);
  const dtend = icalDateTimeLine("DTEND", input.endTime, input);

  const venueName = escapeIcalText(input.venueName);
  const location = input.venueAddress
    ? escapeIcalText(`${input.venueName}, ${input.venueAddress}`)
    : venueName;
  const copy = bookingCatalog(resolveGuestNoticeLocale(input.locale));
  const summary =
    method === "CANCEL"
      ? copy.calendar.cancelledSummary(venueName)
      : copy.calendar.summary(venueName);

  const status = method === "CANCEL" ? "CANCELLED" : "CONFIRMED";

  const description =
    copy.party(input.partySize) +
    (input.guestName ? `\\n${copy.calendar.guest(escapeIcalText(input.guestName))}` : "");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//MBE//Booking//EN`,
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${now}`,
    dtstart,
    dtend,
    `SUMMARY:${summary}`,
    `LOCATION:${location}`,
    `DESCRIPTION:${description}`,
    `STATUS:${status}`,
    // Only emit ORGANIZER/ATTENDEE when a deliverable organizerEmail is
    // explicitly supplied; RSVP=FALSE suppresses reply emails because guests
    // manage bookings through the web link rather than email replies.
    ...(input.organizerEmail && input.guestEmail
      ? [
          `ORGANIZER:mailto:${input.organizerEmail}`,
          `ATTENDEE;RSVP=FALSE:mailto:${input.guestEmail}`,
        ]
      : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.join("\r\n");
}

function icalDateTimeLine(
  name: "DTSTART" | "DTEND",
  value: string,
  input: Pick<IcalEventInput, "date" | "venueTimezone">
): string {
  const local = toVenueLocalTime(value, input.venueTimezone, input.date);
  return local.icalUtc
    ? `${name}:${local.icalUtc}`
    : `${name};TZID=${input.venueTimezone}:${local.icalLocal}`;
}

function formatIcalDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}
