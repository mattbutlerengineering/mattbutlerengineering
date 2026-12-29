import { retry } from "./retry.js";
import { ProviderRejectedError } from "./provider-rejected-error.js";
import { frenchFirst } from "./venue-time.js";
import { resolveGuestNoticeLocale, type GuestNoticeLocale } from "@mbe/types";
import { bookingCatalog } from "./booking-catalogs/index.js";
import { guestSms } from "./closure-content.js";
import { guestClock } from "./guest-clock.js";
import { buildManageUrl } from "./manage-url.js";
import type {
  ClosureSmsInput,
  SmsPort,
  SmsNotificationInput,
  TimeUpgradeSmsInput,
  WaitlistUpdateInput,
  WinbackMessageInput,
  WaitlistAddedInput,
  WaitlistPositionUpdateInput,
  WaitlistTableReadyInput,
  TimeWaitlistOfferSmsInput,
} from "./sms-port.js";

interface TwilioMessages {
  create(params: {
    to: string;
    from: string;
    body: string;
  }): Promise<{ sid: string; status: string }>;
}

interface TwilioClient {
  messages: TwilioMessages;
}

export interface TwilioSmsAdapterConfig {
  client: TwilioClient | null;
  fromNumber: string;
  /** Delay in ms between retry attempts (default: 1000). Used in tests to speed up. */
  retryDelayMs?: number;
}

const MAX_RETRIES = 3;
const DEFAULT_RETRY_DELAY_MS = 1000;

/** 4xx statuses that do not prove the message went unsent: a timeout or a rate limit. */
const AMBIGUOUS_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 429]);

/** Whether Twilio's answer proves it did not accept the message. */
function isDefiniteRejection(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return (
    typeof status === "number" &&
    status >= 400 &&
    status <= 499 &&
    !AMBIGUOUS_CLIENT_STATUSES.has(status)
  );
}

/** The request ran out of time, so Twilio may already have the text: another try could send two. */
function timedOut(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "ECONNABORTED" || code === "ETIMEDOUT";
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function formatDate(dateStr: string, locale = "en-US"): string {
  const match = ISO_DATE.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  const text = date.toLocaleDateString(locale, {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  return frenchFirst(text, locale);
}

const SMS_SEGMENT_LIMIT = 160;

/**
 * Picks the most informative candidate that fits one SMS segment. The manage
 * link is never cut: if even the shortest candidate overflows (the signed
 * token alone is ~170 chars), it is sent whole as a multi-segment message,
 * because a truncated link is a dead link.
 */
function fitReminderBody(candidates: readonly string[]): string {
  return (
    candidates.find((c) => c.length <= SMS_SEGMENT_LIMIT) ?? candidates[candidates.length - 1]!
  );
}

/** The richest candidate, in the guest's language, that fits one message. */
const fitGuestSms = (candidates: readonly string[], locale: GuestNoticeLocale): string =>
  fitReminderBody(candidates.map((c) => guestSms(c, locale)));

export class TwilioSmsAdapter implements SmsPort {
  private readonly client: TwilioClient | null;
  private readonly fromNumber: string;
  private readonly retryDelayMs: number;

  constructor(config: TwilioSmsAdapterConfig) {
    this.client = config.client;
    this.fromNumber = config.fromNumber;
    this.retryDelayMs = config.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  }

  async sendBookingReminder(input: SmsNotificationInput): Promise<void> {
    if (!this.client) return;

    const locale = resolveGuestNoticeLocale(input.locale);
    const when = guestClock(input.startTime, input.venueTimezone, input.date, locale);
    const candidates = bookingCatalog(locale).reminderSms({
      name: input.guestName,
      venue: input.venueName,
      date: formatDate(when.date, locale),
      time: when.clock,
      party: input.partySize,
      url: buildManageUrl(input.manageBaseUrl, input.manageToken),
    });

    await this.sendWithRetry(input.guestPhone, fitGuestSms(candidates, locale));
  }

  async sendClosureNotice(input: ClosureSmsInput): Promise<void> {
    if (!this.client) return;
    await this.sendWithRetry(input.to, input.body);
  }

  async sendTimeUpgradeNotice(
    input: TimeUpgradeSmsInput
  ): Promise<{ providerMessageId: string | null }> {
    // Must not report "sent" without real provider acceptance evidence.
    if (!this.client) throw new Error("SMS is not configured");
    const result = await this.sendWithRetryResult(input.to, input.body);
    return { providerMessageId: typeof result?.sid === "string" ? result.sid : null };
  }

  async sendWaitlistUpdate(input: WaitlistUpdateInput): Promise<void> {
    if (!this.client) return;

    const name = input.guestName ?? "Guest";
    const dateStr = formatDate(input.date);
    const manageUrl = buildManageUrl(input.manageBaseUrl, input.manageToken);

    await this.sendWithRetry(
      input.guestPhone,
      fitReminderBody([
        `${name}, you're on the waitlist at ${input.venueName} for ${dateStr}, party of ${input.partySize}. Check: ${manageUrl}`,
        `${name}, you're on the waitlist at ${input.venueName} ${dateStr}. Check: ${manageUrl}`,
        `Waitlist at ${input.venueName}: ${manageUrl}`,
      ])
    );
  }

  async sendWinbackMessage(input: WinbackMessageInput): Promise<void> {
    if (!this.client) return;

    const locale = resolveGuestNoticeLocale(input.locale);
    const candidates = bookingCatalog(locale).winBack.sms({
      name: input.guestName,
      venue: input.venueName,
      url: input.manageBaseUrl,
    });

    // Win-back keeps its claim unless the text provably never went, so say when that is so.
    await this.sendOrReject(input.guestPhone, fitGuestSms(candidates, locale));
  }

  async sendWaitlistAdded(input: WaitlistAddedInput): Promise<void> {
    if (!this.client) return;

    const locale = resolveGuestNoticeLocale(input.locale);
    const texts = bookingCatalog(locale).waitlist.addedSms({
      name: input.guestName,
      venue: input.venueName ?? null,
      position: input.position,
      waitMinutes: input.estimatedWaitMinutes,
    });

    await this.sendWithRetry(input.guestPhone, fitGuestSms(texts, locale));
  }

  async sendWaitlistPositionUpdate(input: WaitlistPositionUpdateInput): Promise<void> {
    if (!this.client) return;

    const locale = resolveGuestNoticeLocale(input.locale);
    const texts = bookingCatalog(locale).waitlist.movedSms({
      name: input.guestName,
      venue: input.venueName ?? null,
      position: input.position,
      waitMinutes: input.estimatedWaitMinutes,
    });

    await this.sendWithRetry(input.guestPhone, fitGuestSms(texts, locale));
  }

  async sendWaitlistTableReady(input: WaitlistTableReadyInput): Promise<void> {
    if (!this.client) return;

    const locale = resolveGuestNoticeLocale(input.locale);
    const texts = bookingCatalog(locale).waitlist.readySms({
      name: input.guestName,
      venue: input.venueName ?? null,
    });

    await this.sendWithRetry(input.guestPhone, fitGuestSms(texts, locale));
  }

  async sendTimeWaitlistOffer(input: TimeWaitlistOfferSmsInput): Promise<void> {
    if (!this.client) return;

    const locale = resolveGuestNoticeLocale(input.locale);
    const texts = bookingCatalog(locale).timeOfferSms({
      name: input.guestName,
      venue: input.venueName,
      date: formatDate(input.serviceDate, locale),
      time: guestClock(input.requestedTime, "UTC", input.serviceDate, locale).clock,
      party: input.partySize,
      url: input.claimUrl,
    });

    await this.sendWithRetry(input.guestPhone, fitGuestSms(texts, locale));
  }

  /** Like `sendWithRetry`, but throws `ProviderRejectedError` when no attempt can have sent. */
  private async sendOrReject(to: string, body: string): Promise<void> {
    let maybeSent = false;
    try {
      await this.sendWithRetryResult(to, body, (error) => {
        maybeSent ||= !isDefiniteRejection(error);
      });
    } catch (error) {
      if (maybeSent) throw error;
      // Twilio's message can quote the guest's number, and this one is logged.
      const { status, code } = error as { status?: number; code?: number };
      throw new ProviderRejectedError(
        `Twilio refused the message (status ${status}, code ${code})`
      );
    }
  }

  private async sendWithRetry(to: string, body: string): Promise<void> {
    await this.sendWithRetryResult(to, body);
  }

  private sendWithRetryResult(
    to: string,
    body: string,
    onFailure?: (error: unknown) => void
  ): Promise<{ sid: string; status: string }> {
    return retry(
      () =>
        this.client!.messages.create({
          to,
          from: this.fromNumber,
          body,
        }).catch((error: unknown) => {
          onFailure?.(error);
          throw error;
        }),
      {
        maxRetries: MAX_RETRIES - 1,
        baseDelayMs: this.retryDelayMs,
        jitter: true,
        isRetryable: (error) => !timedOut(error),
      }
    );
  }
}
