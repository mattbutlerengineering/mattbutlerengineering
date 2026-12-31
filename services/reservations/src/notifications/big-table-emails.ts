import { resolveGuestNoticeLocale, type GuestNoticeLocale } from "@mbe/types";
import { bookingCatalog } from "./booking-catalogs/index.js";
import type { EventFacts } from "./booking-catalogs/types.js";
import { closureCatalog } from "./closure-catalogs/index.js";
import { longDate } from "./venue-time.js";
import { escapeHtml } from "./email-content.js";
import type { ClosureEmailInput } from "./port.js";

/**
 * The Big Table (#13980) emails. All are transactional replies to something the
 * recipient started, so none carries an unsubscribe link.
 */
export interface EventDetails {
  venueName: string;
  guestName: string;
  /** Venue-local calendar date, `YYYY-MM-DD`. */
  requestedDate: string;
  partySize: number;
  /** The guest's language, for the emails written to them; anything unsupported is en-US. */
  locale?: string;
}

export interface ProposalNotice extends EventDetails {
  guestEmail: string;
}

/** The copy and the escaped values of an email to the guest, in their language. */
function guestCopy(event: EventDetails) {
  const locale = resolveGuestNoticeLocale(event.locale);
  const facts: EventFacts = {
    venue: escapeHtml(event.venueName),
    date: longDate(event.requestedDate, locale),
    party: event.partySize,
  };
  return { copy: bookingCatalog(locale).event, facts, locale };
}

export function proposalEmail(notice: ProposalNotice, link: string): ClosureEmailInput {
  const { copy, facts } = guestCopy(notice);
  return toGuest(
    notice.guestEmail,
    copy.subject.proposal(notice.venueName),
    copy.hello(escapeHtml(notice.guestName)),
    `<p>${copy.proposal(facts)}</p>` +
      `<p><a href="${escapeHtml(link)}">${copy.proposalLink}</a></p>` +
      `<p>${copy.proposalLinkNote}</p>`
  );
}

export interface BigTableMailer {
  readonly emailEnabled?: boolean;
  sendClosureEmail(input: ClosureEmailInput): Promise<void>;
}

/**
 * Sends one email and says whether the provider took it, for a caller that must
 * not fail its own request over an email. The adapter returns silently when no
 * provider is configured, so that case is checked first.
 */
export async function trySendEmail(
  mailer: BigTableMailer,
  mail: ClosureEmailInput,
  onError: (error: unknown) => void
): Promise<boolean> {
  if (!mailer.emailEnabled) return false;
  try {
    await mailer.sendClosureEmail(mail);
    return true;
  } catch (error) {
    onError(error);
    return false;
  }
}

/** An event the guest is coming to. */
export interface UpcomingEvent extends EventDetails {
  /** Venue-local start as "HH:MM"; absent when the booking is gone. */
  startTime: string | null;
  /** The venue's one-line address, or null when it has saved none. */
  venueAddress: string | null;
}

export interface ConfirmedEvent extends UpcomingEvent {
  /** Formatted money, or null for a free proposal. */
  deposit: string | null;
  /** The cancellation terms the guest accepted; `null` when the whole deposit always comes back. */
  depositTerms: { freeHours: number; lateFee: string } | null;
}

/** "18:00" as the guest's language writes it. */
function clockTime(time: string | null, locale: GuestNoticeLocale): string | null {
  if (!time) return null;
  const [hour, minute] = time.split(":").map(Number);
  return escapeHtml(closureCatalog(locale).clock(hour!, minute!));
}

const where = (event: UpcomingEvent): string =>
  event.venueAddress ? `<p>${escapeHtml(event.venueAddress)}</p>` : "";

const toGuest = (to: string, subject: string, hello: string, body: string): ClosureEmailInput => ({
  to,
  subject,
  html: `<p>${hello}</p>${body}`,
});

export function confirmationEmail(to: string, event: ConfirmedEvent): ClosureEmailInput {
  const { copy, facts, locale } = guestCopy(event);
  const deposit = event.deposit
    ? ` ${copy.deposit(escapeHtml(event.deposit))} ${copy.depositTerms(
        event.depositTerms && {
          freeHours: event.depositTerms.freeHours,
          lateFee: escapeHtml(event.depositTerms.lateFee),
        }
      )}`
    : "";
  return toGuest(
    to,
    copy.subject.confirmation(event.venueName),
    copy.hello(escapeHtml(event.guestName)),
    `<p>${copy.confirmation({ ...facts, time: clockTime(event.startTime, locale) })}${deposit}</p>` +
      where(event) +
      `<p>${copy.toChange(facts.venue)}</p>`
  );
}

export function eventReminderEmail(to: string, event: UpcomingEvent): ClosureEmailInput {
  const { copy, facts, locale } = guestCopy(event);
  return toGuest(
    to,
    copy.subject.reminder(event.venueName),
    copy.hello(escapeHtml(event.guestName)),
    `<p>${copy.reminder({ ...facts, time: clockTime(event.startTime, locale) })}</p>` +
      where(event) +
      `<p>${copy.toChange(facts.venue)}</p>`
  );
}

export function requestDeclinedEmail(to: string, event: EventDetails): ClosureEmailInput {
  const { copy, facts } = guestCopy(event);
  return toGuest(
    to,
    copy.subject.declined(event.venueName),
    copy.hello(escapeHtml(event.guestName)),
    `<p>${copy.declined(facts)}</p>`
  );
}

/** To the venue, so always in English. */
export function venueAnswerEmail(
  to: string,
  event: EventDetails,
  answer: "accepted" | "declined" | "asked for changes to",
  note: string | null
): ClosureEmailInput {
  const guest = escapeHtml(event.guestName);
  return {
    to,
    subject: `${event.guestName} ${answer} the event proposal`,
    html:
      `<p>${guest} ${answer} the proposal for a party of ${event.partySize} on ${longDate(event.requestedDate)}.</p>` +
      (note ? `<p>Their note: ${escapeHtml(note)}</p>` : ""),
  };
}
