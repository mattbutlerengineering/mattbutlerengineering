import type { GuestNoticeLocale } from "@mbe/types";

export type BookingEmailEvent = "confirmation" | "reminder" | "modified" | "cancelled";

/**
 * One language's wording for the booking emails and their calendar entries (#14727). The builders
 * in `../email-content.ts` and `../ical.ts` pick the facts, escape them and lay them out; a catalog
 * only words them. Dates and clock times use the closure catalog of the same language.
 */
export interface BookingCatalog {
  readonly locale: GuestNoticeLocale;
  readonly heading: Readonly<Record<BookingEmailEvent, string>>;
  /** `venue` is plain text, not HTML. */
  readonly subject: Readonly<Record<BookingEmailEvent, (venue: string) => string>>;
  /** "Monday, June 15, 2026 at 7:00 PM EDT" */
  when(date: string, time: string): string;
  party(size: number): string;
  readonly manageLink: string;
  readonly calendar: {
    /** `venue` and `name` are already escaped for the calendar file. */
    summary(venue: string): string;
    cancelledSummary(venue: string): string;
    guest(name: string): string;
  };
  /** Reminder texts, most informative first; the sender picks the first that fits one message. */
  reminderSms(f: ReminderSmsFacts): readonly string[];
  /** The notice that a time upgrade moved the booking. */
  readonly timeUpgrade: {
    /** `venue` is plain text, not HTML. */
    subject(venue: string, date: string): string;
    readonly heading: string;
    /** `name`, `venue` and `date` are already HTML-escaped. */
    hello(name: string | null): string;
    body(f: { venue: string; date: string; party: number }): string;
    readonly previousTime: string;
    readonly newTime: string;
    readonly calendarAttached: string;
    readonly manageLink: string;
    sms(f: TimeUpgradeSmsFacts): string;
  };
  /**
   * The email after a visit. Values are already HTML-escaped, except in `subject`; `link` wraps
   * its text in the anchor.
   */
  readonly thankYou: {
    subject(venue: string): string;
    title(venue: string): string;
    heading(name: string | null): string;
    visited(venue: string, date: string): string;
    readonly seeYouAgain: string;
    bookAgain(venue: string): string;
    readonly privateFeedback: string;
    shareFeedback(link: LinkText): string;
    unsubscribe(link: LinkText): string;
  };
  /** The message to a guest who has not been in for a while. */
  readonly winBack: {
    /** `name` is plain text, not HTML. */
    subject(name: string): string;
    /** `name` and `venue` are already HTML-escaped. */
    hello(name: string): string;
    body(venue: string): string;
    bookAgain(venue: string): string;
    /** Texts, most informative first; the sender picks the first that fits one message. */
    sms(f: { name: string | null; venue: string; url: string }): readonly string[];
  };
}

type LinkText = (text: string) => string;

export interface ReminderSmsFacts {
  name: string | null;
  venue: string;
  date: string;
  time: string;
  party: number;
  url: string;
}

export interface TimeUpgradeSmsFacts {
  venue: string;
  date: string;
  party: number;
  previous: string;
  next: string;
  url: string | null;
}
