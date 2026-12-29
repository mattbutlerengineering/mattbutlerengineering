import { retry } from "./retry.js";
import { ProviderRejectedError } from "./provider-rejected-error.js";
import { frenchFirst, toVenueLocalTime } from "./venue-time.js";
import { resolveGuestNoticeLocale } from "@mbe/types";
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

/** "Ana, your table…", or "Your table…" when a long name would not fit one segment. */
const fitGreeted = (name: string, text: string): string =>
  fitReminderBody([`${name}, ${text}`, text.charAt(0).toUpperCase() + text.slice(1)]);

/** Says which restaurant a text is from: guests can be in line at two places (#14738). */
const atVenue = ({ venueName }: { venueName?: string | null }): string =>
  venueName ? ` at ${venueName}` : "";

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

    await this.sendWithRetry(
      input.guestPhone,
      fitReminderBody(candidates.map((c) => guestSms(c, locale)))
    );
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

    const name = input.guestName ?? "Guest";
    const url = input.manageBaseUrl;

    // Win-back keeps its claim unless the text provably never went, so say when that is so.
    await this.sendOrReject(
      input.guestPhone,
      fitReminderBody([
        `${name}, we miss you at ${input.venueName}! Book again: ${url}`,
        `We miss you at ${input.venueName}! Book again: ${url}`,
        `${input.venueName}: ${url}`,
      ])
    );
  }

  async sendWaitlistAdded(input: WaitlistAddedInput): Promise<void> {
    if (!this.client) return;

    const name = input.guestName ?? "Guest";
    const wait =
      input.estimatedWaitMinutes === null
        ? "estimate unavailable"
        : `est. ${input.estimatedWaitMinutes} min wait`;
    const text = `you're #${input.position}${atVenue(input)}, ${wait}. We'll text when your table is ready.`;

    await this.sendWithRetry(input.guestPhone, fitGreeted(name, text));
  }

  async sendWaitlistPositionUpdate(input: WaitlistPositionUpdateInput): Promise<void> {
    if (!this.client) return;

    const name = input.guestName ?? "Guest";
    const wait =
      input.estimatedWaitMinutes === null ? "" : `, est. ${input.estimatedWaitMinutes} min`;
    const text = `update: you're now #${input.position}${atVenue(input)}${wait}.`;

    await this.sendWithRetry(input.guestPhone, fitGreeted(name, text));
  }

  async sendWaitlistTableReady(input: WaitlistTableReadyInput): Promise<void> {
    if (!this.client) return;

    const name = input.guestName ?? "Guest";
    const text = `your table${atVenue(input)} is ready! Please check in within 5 minutes.`;

    await this.sendWithRetry(input.guestPhone, fitGreeted(name, text));
  }

  async sendTimeWaitlistOffer(input: TimeWaitlistOfferSmsInput): Promise<void> {
    if (!this.client) return;

    const name = input.guestName ?? "Guest";
    const dateStr = formatDate(input.serviceDate);
    const time = toVenueLocalTime(input.requestedTime, "UTC", input.serviceDate).display;
    await this.sendWithRetry(
      input.guestPhone,
      fitReminderBody([
        `${name}, a table opened at ${input.venueName} for ${dateStr} at ${time} (party of ${input.partySize}). Claim within 30 min: ${input.claimUrl}`,
        `${name}, table open at ${input.venueName} ${dateStr} ${time}. Claim in 30 min: ${input.claimUrl}`,
        `${input.venueName} ${dateStr} ${time}: ${input.claimUrl}`,
      ])
    );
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
      }
    );
  }
}
