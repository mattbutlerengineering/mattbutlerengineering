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

/** A calendar date in words; formatted in UTC so it never shifts a day. */
export function longDate(isoDate: string): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" }).format(
    new Date(`${isoDate}T00:00:00.000Z`)
  );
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
