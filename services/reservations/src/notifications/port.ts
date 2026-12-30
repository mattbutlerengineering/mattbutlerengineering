export interface BookingNotificationInput {
  reservationId: string;
  date: string;
  startTime: string;
  endTime: string;
  partySize: number;
  guestName: string | null;
  guestEmail: string;
  guestPhone: string | null;
  specialRequests: string | null;
  venueName: string;
  venueTimezone: string;
  venueAddress: string | null;
  /** Links a cancellation email to the venue's booking page; absent means no link. */
  venueSlug?: string | null;
  manageToken: string;
  /**
   * The reservation's `updatedAt`. The iCal SEQUENCE for confirm/modify/cancel
   * is derived from it (see `calendarSequence`) so it only ever increases.
   */
  updatedAt?: string;
  /** Explicit SEQUENCE override; takes precedence over `updatedAt`. */
  sequence?: number;
  /**
   * The host the guest booked on (#7892) — `null`/absent keeps the
   * mattbutlerengineering.com brand and from-address.
   */
  originHost?: string | null;
  /** The language the guest booked in; absent or unsupported means en-US (#14727). */
  locale?: string;
}

export interface WinBackNotificationInput {
  guestName: string;
  guestEmail: string;
  venueName: string;
  /** Venue slug for building the one-tap `/v/:slug?src=win_back` booking link (#12879). */
  venueSlug?: string | null;
  /** Sent to the provider so a retried call for the same claim delivers once. */
  idempotencyKey?: string;
  /** The language of the guest's latest booking; absent or unsupported means en-US (#14763). */
  locale?: string;
}

export interface ThankYouEmailInput {
  guestEmail: string;
  guestFirstName: string | null;
  venueName: string;
  /** Venue slug for building the one-tap `/v/:slug?src=direct` "Book again" link (#12879). */
  venueSlug?: string | null;
  /** The host the guest booked on (#7892) — null/absent keeps the default web origin. */
  originHost?: string | null;
  visitDate: string;
  /** The venue's public review page (`settings.feedbackUrl`). */
  feedbackUrl: string | null;
  /** Capability for the private `/feedback/:token` page (#14091). Never log it. */
  feedbackToken: string;
  unsubscribeToken: string;
  /** The language the guest booked in; absent or unsupported means en-US (#14763). */
  locale?: string;
}

export interface ClosureEmailInput {
  to: string;
  subject: string;
  html: string;
  /** Calendar file that updates or removes the guest's entry for the booking. */
  calendar?: { content: string; method: "REQUEST" | "CANCEL" };
  /** Sent to the provider so a retried job delivers once; the payload must not change. */
  idempotencyKey?: string;
  /** The host the guest booked on (#7892) — `null`/absent keeps the mattbutlerengineering.com brand. */
  originHost?: string | null;
}

export interface ProviderDeliveryReceipt {
  providerMessageId: string | null;
}

export interface TimeUpgradeEmailInput {
  to: string;
  subject: string;
  html: string;
  ical: string;
  icalMethod?: "REQUEST" | "CANCEL";
  idempotencyKey: string;
  originHost?: string | null;
}

export interface WaitlistTableReadyEmailInput {
  guestEmail: string;
  guestName: string | null;
  /** Null when it could not be read. */
  venueName: string | null;
  waitlistEntryId?: string;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface NotificationPort {
  /** True when the underlying email provider is actually configured to send. */
  readonly emailEnabled?: boolean;
  /** A closure notice, already rendered (see closure-content.ts). */
  sendClosureNotice(input: ClosureEmailInput): Promise<void>;
  sendTimeUpgradeNotice?(input: TimeUpgradeEmailInput): Promise<ProviderDeliveryReceipt>;
  sendWaitlistTableReady?(input: WaitlistTableReadyEmailInput): Promise<void>;
  sendBookingConfirmation(input: BookingNotificationInput): Promise<void>;
  sendBookingReminder(input: BookingNotificationInput): Promise<void>;
  sendBookingModified(input: BookingNotificationInput): Promise<void>;
  sendBookingCancelled(input: BookingNotificationInput): Promise<void>;
  sendWinBack(input: WinBackNotificationInput): Promise<void>;
  sendThankYouEmail(input: ThankYouEmailInput): Promise<void>;
}
