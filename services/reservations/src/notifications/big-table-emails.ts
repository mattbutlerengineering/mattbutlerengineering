import { longDate } from "./venue-time.js";
import { escapeHtml } from "./email-content.js";
import type { ClosureEmailInput } from "./port.js";

/**
 * The Big Table (#13980) emails. All are transactional replies to something the
 * recipient started, so none carries an unsubscribe link.
 */
export interface ProposalNotice {
  guestEmail: string;
  guestName: string;
  venueName: string;
  /** Venue-local calendar date, `YYYY-MM-DD`. */
  requestedDate: string;
  partySize: number;
}

export function proposalEmail(notice: ProposalNotice, link: string): ClosureEmailInput {
  const venue = escapeHtml(notice.venueName);
  return {
    to: notice.guestEmail,
    subject: `Your event proposal from ${notice.venueName}`,
    html:
      `<p>Hi ${escapeHtml(notice.guestName)},</p>` +
      `<p>${venue} has put together a proposal for your party of ${notice.partySize} on ${longDate(notice.requestedDate)}.</p>` +
      `<p><a href="${escapeHtml(link)}">View and answer your proposal</a></p>` +
      `<p>The link works for 14 days and is only for you.</p>`,
  };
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

export interface EventDetails {
  venueName: string;
  guestName: string;
  /** Venue-local calendar date, `YYYY-MM-DD`. */
  requestedDate: string;
  partySize: number;
}

/** An event the guest is coming to. */
export interface UpcomingEvent extends EventDetails {
  /** Venue-local start, e.g. "6:00 PM"; absent when the booking is gone. */
  startTime: string | null;
  /** The venue's one-line address, or null when it has saved none. */
  venueAddress: string | null;
}

export interface ConfirmedEvent extends UpcomingEvent {
  /** Formatted money, or null for a free proposal. */
  deposit: string | null;
}

const when = (event: EventDetails, startTime: string | null): string =>
  `${longDate(event.requestedDate)}${startTime ? ` at ${escapeHtml(startTime)}` : ""}`;

const where = (event: UpcomingEvent): string =>
  event.venueAddress ? `<p>${escapeHtml(event.venueAddress)}</p>` : "";

const toGuest = (to: string, subject: string, name: string, body: string): ClosureEmailInput => ({
  to,
  subject,
  html: `<p>Hi ${escapeHtml(name)},</p>${body}`,
});

export function confirmationEmail(to: string, event: ConfirmedEvent): ClosureEmailInput {
  const venue = escapeHtml(event.venueName);
  const deposit = event.deposit ? ` We received your ${escapeHtml(event.deposit)} deposit.` : "";
  return toGuest(
    to,
    `Your event at ${event.venueName} is confirmed`,
    event.guestName,
    `<p>Your event at ${venue} is confirmed for a party of ${event.partySize} on ${when(event, event.startTime)}.${deposit}</p>` +
      where(event) +
      `<p>To change anything, contact ${venue}.</p>`
  );
}

export function eventReminderEmail(to: string, event: UpcomingEvent): ClosureEmailInput {
  const venue = escapeHtml(event.venueName);
  return toGuest(
    to,
    `Reminder: your event at ${event.venueName}`,
    event.guestName,
    `<p>${venue} is expecting your party of ${event.partySize} on ${when(event, event.startTime)}.</p>` +
      where(event) +
      `<p>To change anything, contact ${venue}.</p>`
  );
}

export function requestDeclinedEmail(to: string, event: EventDetails): ClosureEmailInput {
  return toGuest(
    to,
    `Your event request at ${event.venueName}`,
    event.guestName,
    `<p>${escapeHtml(event.venueName)} can't host your party of ${event.partySize} on ${longDate(event.requestedDate)}.</p>`
  );
}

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
