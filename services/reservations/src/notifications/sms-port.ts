export interface SmsNotificationInput {
  reservationId: string;
  date: string;
  startTime: string;
  /** IANA timezone used to render `startTime` as venue-local time. */
  venueTimezone: string;
  partySize: number;
  guestName: string | null;
  guestPhone: string;
  venueName: string;
  manageToken: string;
  manageBaseUrl: string;
  /** The language the guest booked in; absent or unsupported means en-US (#14739). */
  locale?: string;
}

export interface WaitlistUpdateInput {
  guestName: string | null;
  guestPhone: string;
  venueName: string;
  date: string;
  partySize: number;
  manageToken: string;
  manageBaseUrl: string;
}

export interface WinbackMessageInput {
  guestName: string | null;
  guestPhone: string;
  venueName: string;
  manageBaseUrl: string;
  /** The language of the guest's latest booking; absent or unsupported means en-US (#14763). */
  locale?: string;
}

export interface WaitlistAddedInput {
  guestPhone: string;
  guestName: string | null;
  /** Left out of the text when it could not be read. */
  venueName?: string | null;
  position: number;
  estimatedWaitMinutes: number | null;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface WaitlistPositionUpdateInput {
  guestPhone: string;
  guestName: string | null;
  /** Left out of the text when it could not be read. */
  venueName?: string | null;
  position: number;
  estimatedWaitMinutes: number | null;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface WaitlistTableReadyInput {
  guestPhone: string;
  guestName: string | null;
  /** Left out of the text when it could not be read. */
  venueName?: string | null;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface TimeWaitlistOfferSmsInput {
  guestPhone: string;
  guestName: string | null;
  venueName: string;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  claimUrl: string;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface ClosureSmsInput {
  to: string;
  /** The whole body: a link is never truncated. */
  body: string;
}

export interface TimeUpgradeSmsInput {
  to: string;
  /** The whole body: a manage link is never truncated. */
  body: string;
  idempotencyKey?: string;
}

export interface SmsPort {
  /** A closure notice, already rendered (see closure-content.ts). */
  sendClosureNotice(input: ClosureSmsInput): Promise<void>;
  sendTimeUpgradeNotice?(input: TimeUpgradeSmsInput): Promise<{ providerMessageId: string | null }>;
  sendBookingReminder(input: SmsNotificationInput): Promise<void>;
  sendWaitlistUpdate(input: WaitlistUpdateInput): Promise<void>;
  sendWinbackMessage(input: WinbackMessageInput): Promise<void>;
  sendWaitlistAdded(input: WaitlistAddedInput): Promise<void>;
  sendWaitlistPositionUpdate(input: WaitlistPositionUpdateInput): Promise<void>;
  sendWaitlistTableReady(input: WaitlistTableReadyInput): Promise<void>;
  sendTimeWaitlistOffer?(input: TimeWaitlistOfferSmsInput): Promise<void>;
}
