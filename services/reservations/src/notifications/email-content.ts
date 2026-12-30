import { resolveGuestNoticeLocale, type GuestNoticeLocale } from "@mbe/types";
import type { BookingNotificationInput } from "./port.js";
import { bookingCatalog, type BookingEmailEvent } from "./booking-catalogs/index.js";
import { guestClock } from "./guest-clock.js";
import { escapeHtml, sanitizeUrl } from "./sanitize.js";
import { escapeIcalText } from "./ical.js";
import { longDate } from "./venue-time.js";
import { buildManageUrl, buildVenueBookUrl } from "./manage-url.js";
import { emailedManageToken } from "../services/manage-token.js";

export { escapeHtml, sanitizeUrl, escapeIcalText };

export type NotificationEventType = BookingEmailEvent;

export interface BookingEmailTemplateInput extends BookingNotificationInput {
  manageBaseUrl: string;
}

interface BookingEmailTemplate {
  subject: string;
  html: string;
}

/** The venue-local date and time as the guest's language writes them. */
function whenLine(input: BookingNotificationInput, locale: GuestNoticeLocale): string {
  const when = guestClock(input.startTime, input.venueTimezone, input.date, locale);
  const date = longDate(when.date, locale);
  return bookingCatalog(locale).when(
    date.charAt(0).toUpperCase() + date.slice(1),
    when.clockWithZone
  );
}

/**
 * Builds the manage/cancel link HTML, or "" if the constructed URL fails
 * sanitizeUrl's scheme check — never renders an unsafe href.
 */
function manageLinkHtml(manageBaseUrl: string, manageToken: string, label: string): string {
  const rawUrl = buildManageUrl(manageBaseUrl, emailedManageToken(manageToken));
  const safeUrl = sanitizeUrl(rawUrl);
  if (!safeUrl) return "";
  return `<p><a href="${escapeHtml(safeUrl)}">${label}</a></p>`;
}

/** "Book again" link to the venue's booking page, or "" without a safe URL. */
function bookAgainHtml(input: BookingEmailTemplateInput, locale: GuestNoticeLocale): string {
  if (!input.venueSlug) return "";
  const safeUrl = sanitizeUrl(buildVenueBookUrl(input.manageBaseUrl, input.venueSlug, "direct"));
  if (!safeUrl) return "";
  const label = bookingCatalog(locale).winBack.bookAgain(escapeHtml(input.venueName));
  return `<p><a href="${escapeHtml(safeUrl)}">${label}</a></p>`;
}

/**
 * Single template shared by all four booking-notification email events
 * (confirmation, reminder, modified, cancelled). Consolidates HTML escaping,
 * manage-link URL sanitization, and per-event copy in one place so a new
 * event branch can't accidentally skip escaping.
 */
export function buildBookingEmail(
  input: BookingEmailTemplateInput,
  event: NotificationEventType
): BookingEmailTemplate {
  const locale = resolveGuestNoticeLocale(input.locale);
  const copy = bookingCatalog(locale);
  const isCancelled = event === "cancelled";

  const lines = [
    `<h1>${copy.heading[event]}</h1>`,
    `<p><strong>${escapeHtml(input.venueName)}</strong></p>`,
    `<p>${whenLine(input, locale)} — ${copy.party(input.partySize)}</p>`,
  ];

  if (!isCancelled && input.venueAddress) {
    lines.push(`<p>${escapeHtml(input.venueAddress)}</p>`);
  }

  lines.push(
    isCancelled
      ? bookAgainHtml(input, locale)
      : manageLinkHtml(input.manageBaseUrl, input.manageToken, copy.manageLink)
  );

  return { subject: copy.subject[event](input.venueName), html: lines.join("\n") };
}
