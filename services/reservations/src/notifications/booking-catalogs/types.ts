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
}
