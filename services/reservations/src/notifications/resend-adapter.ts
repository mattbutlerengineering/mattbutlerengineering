import type {
  ClosureEmailInput,
  NotificationPort,
  BookingNotificationInput,
  ProviderDeliveryReceipt,
  TimeUpgradeEmailInput,
  WaitlistTableReadyEmailInput,
  WinBackNotificationInput,
  ThankYouEmailInput,
} from "./port.js";
import { resolveGuestNoticeLocale } from "@mbe/types";
import { bookingCatalog } from "./booking-catalogs/index.js";
import { buildBookingEmailContent } from "./booking-email-content.js";
import { escapeHtml, sanitizeUrl } from "./email-content.js";
import { buildFeedbackUrl, buildVenueBookUrl } from "./manage-url.js";
import { longDate } from "./venue-time.js";
import {
  EmailNotConfiguredError,
  InvalidRecipientError,
  ProviderRejectedError,
} from "./provider-rejected-error.js";

export interface ResendClient {
  emails: {
    // The SDK resolves `{ data, error }` on EVERY failure rather than throwing: a network
    // failure is `statusCode: null`, an HTTP failure carries the response's status.
    send(
      payload: Record<string, unknown>,
      options?: { idempotencyKey?: string; signal?: AbortSignal }
    ): Promise<{
      data?: unknown;
      error?: { name?: string; message: string; statusCode?: number | null } | null;
    }>;
  };
}

/**
 * How long one send may take. The SDK sets no limit, and a stalled send would outlast the job
 * worker's 60-second lease, so a second server would send the same email.
 */
const DEFAULT_SEND_TIMEOUT_MS = 20_000;

/** 4xx statuses that do NOT prove the message went unsent: a timeout, a rate limit whose request may have been accepted first, and an idempotent request still in flight. */
const AMBIGUOUS_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 429]);
const IN_FLIGHT_ERROR_NAME = "concurrent_idempotent_requests";

/**
 * Whether the provider's answer proves the message was NOT accepted: a 4xx it returned about
 * this request. A network failure (`statusCode: null`), a 5xx or a gateway page says nothing
 * about whether the provider delivered, so those stay ambiguous.
 */
function isDefiniteRejection(error: { name?: string; statusCode?: number | null }): boolean {
  const status = error.statusCode;
  return (
    typeof status === "number" &&
    status >= 400 &&
    status <= 499 &&
    !AMBIGUOUS_CLIENT_STATUSES.has(status) &&
    error.name !== IN_FLIGHT_ERROR_NAME
  );
}

/** A `validation_error` that names the `to` field: the address itself was refused. */
function isInvalidRecipient(error: { name?: string; message: string }): boolean {
  return error.name === "validation_error" && /`to`/.test(error.message);
}

export interface ResendAdapterConfig {
  resend: ResendClient | null;
  fromAddress: string;
  /**
   * Web origin for the guest-facing manage / cancel / modify PAGE. Never used
   * to build an API path — see `publicApiBaseUrl`.
   */
  manageBaseUrl: string;
  /**
   * API origin for guest-facing API links — currently only the unsubscribe
   * endpoint (`/public/v1/guests/unsubscribe`), which is an API route that
   * renders its own confirmation page, not a web page.
   *
   * Separate from `manageBaseUrl` because the two links have different
   * destinations: one base serving both meant setting it correctly for one
   * necessarily pointed the other at the wrong host (#4517).
   *
   * `null` means unconfigured, and post-visit emails are refused rather than
   * sent with a link built from a guessed host.
   */
  publicApiBaseUrl: string | null;
  /**
   * Resolves the from-address and manage-link base for a booking's origin
   * host (#7892) — e.g. eat-sheet.com's booking emails get that brand's
   * display name and manage link. Omitted (or an unrecognized host) keeps
   * `fromAddress` / `manageBaseUrl` above for every send, today's behavior.
   */
  brandFor?(originHost: string | null): { fromAddress: string; manageBaseUrl: string };
  /** Milliseconds one send may take before it fails; 20 seconds when omitted. */
  sendTimeoutMs?: number;
}

export class ResendNotificationAdapter implements NotificationPort {
  private readonly resend: ResendClient | null;
  private readonly fromAddress: string;
  private readonly manageBaseUrl: string;
  private readonly publicApiBaseUrl: string | null;
  private readonly sendTimeoutMs: number;
  private readonly brandFor: (originHost: string | null) => {
    fromAddress: string;
    manageBaseUrl: string;
  };

  constructor(config: ResendAdapterConfig) {
    this.resend = config.resend;
    this.fromAddress = config.fromAddress;
    this.manageBaseUrl = config.manageBaseUrl;
    this.publicApiBaseUrl = config.publicApiBaseUrl;
    this.sendTimeoutMs = config.sendTimeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;
    this.brandFor =
      config.brandFor ??
      (() => ({ fromAddress: this.fromAddress, manageBaseUrl: this.manageBaseUrl }));
  }

  get emailEnabled(): boolean {
    return this.resend !== null;
  }

  /**
   * Single send path: converts the SDK's `{ error }` result into a rejection so
   * the dispatcher, retry policy and failure log see a failed email as failed.
   */
  private async send(
    payload: Record<string, unknown>,
    options?: { idempotencyKey: string }
  ): Promise<ProviderDeliveryReceipt> {
    if (!this.resend) return { providerMessageId: null };
    const { data, error } = await this.resend.emails.send(payload, {
      ...options,
      signal: AbortSignal.timeout(this.sendTimeoutMs),
    });
    if (error) {
      const message = `Resend send failed${error.name ? ` (${error.name})` : ""}: ${error.message}`;
      // Only a proven refusal is a ProviderRejectedError; callers may retry after one (win-back).
      if (isInvalidRecipient(error)) throw new InvalidRecipientError(message);
      throw isDefiniteRejection(error) ? new ProviderRejectedError(message) : new Error(message);
    }
    const id =
      data && typeof data === "object" && typeof (data as { id?: unknown }).id === "string"
        ? (data as { id: string }).id
        : null;
    return { providerMessageId: id };
  }

  async sendTimeUpgradeNotice(input: TimeUpgradeEmailInput): Promise<ProviderDeliveryReceipt> {
    // Must not report "sent" without real provider acceptance evidence.
    if (!this.resend) throw new EmailNotConfiguredError();
    const brand = this.brandFor(input.originHost ?? null);
    return this.send(
      {
        from: brand.fromAddress,
        to: input.to,
        subject: input.subject,
        html: input.html,
        attachments: [
          {
            filename: "reservation.ics",
            content: input.ical,
            contentType: `text/calendar; method=${input.icalMethod ?? "REQUEST"}`,
          },
        ],
      },
      { idempotencyKey: input.idempotencyKey }
    );
  }

  async sendClosureNotice(input: ClosureEmailInput): Promise<void> {
    const brand = this.brandFor(input.originHost ?? null);
    await this.send(
      {
        from: brand.fromAddress,
        to: input.to,
        subject: input.subject,
        html: input.html,
        ...(input.calendar
          ? {
              attachments: [
                {
                  filename: "reservation.ics",
                  content: input.calendar.content,
                  contentType: `text/calendar; method=${input.calendar.method}`,
                },
              ],
            }
          : {}),
      },
      input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined
    );
  }

  async sendWaitlistTableReady(input: WaitlistTableReadyEmailInput): Promise<void> {
    if (!this.resend) throw new EmailNotConfiguredError();
    const locale = resolveGuestNoticeLocale(input.locale);
    const copy = bookingCatalog(locale).waitlist.readyEmail;
    const safeVenueName = input.venueName === null ? null : escapeHtml(input.venueName);
    const safeGuestName = input.guestName?.trim() ? escapeHtml(input.guestName.trim()) : null;
    const idempotency = input.waitlistEntryId
      ? { idempotencyKey: `waitlist-table-ready:${input.waitlistEntryId}` }
      : undefined;
    await this.send(
      {
        from: this.fromAddress,
        to: input.guestEmail,
        subject: copy.subject(input.venueName),
        html: `<!DOCTYPE html>
<html lang="${locale === "en-US" ? "en" : locale}">
<head><meta charset="UTF-8" /><title>${copy.title}</title></head>
<body style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
  <h2>${copy.heading(safeVenueName)}</h2>
  <p>${copy.hello(safeGuestName)}</p>
  <p>${copy.body}</p>
</body>
</html>`,
      },
      idempotency
    );
  }

  async sendBookingConfirmation(input: BookingNotificationInput): Promise<void> {
    if (!this.resend) return;
    const brand = this.brandFor(input.originHost ?? null);
    const content = buildBookingEmailContent(input, "confirmation", brand.manageBaseUrl);
    await this.send({
      from: brand.fromAddress,
      to: input.guestEmail,
      subject: content.subject,
      html: content.html,
      attachments: [
        {
          filename: "reservation.ics",
          content: content.ical,
          contentType: `text/calendar; method=${content.icalMethod}`,
        },
      ],
    });
  }

  async sendBookingReminder(input: BookingNotificationInput): Promise<void> {
    if (!this.resend) return;
    const brand = this.brandFor(input.originHost ?? null);
    const content = buildBookingEmailContent(input, "reminder", brand.manageBaseUrl);
    await this.send({
      from: brand.fromAddress,
      to: input.guestEmail,
      subject: content.subject,
      html: content.html,
    });
  }

  async sendBookingModified(input: BookingNotificationInput): Promise<void> {
    if (!this.resend) return;
    const brand = this.brandFor(input.originHost ?? null);
    const content = buildBookingEmailContent(input, "modified", brand.manageBaseUrl);
    await this.send({
      from: brand.fromAddress,
      to: input.guestEmail,
      subject: content.subject,
      html: content.html,
      attachments: [
        {
          filename: "reservation.ics",
          content: content.ical,
          contentType: `text/calendar; method=${content.icalMethod}`,
        },
      ],
    });
  }

  async sendBookingCancelled(input: BookingNotificationInput): Promise<void> {
    if (!this.resend) return;
    const brand = this.brandFor(input.originHost ?? null);
    const content = buildBookingEmailContent(input, "cancelled", brand.manageBaseUrl);
    await this.send({
      from: brand.fromAddress,
      to: input.guestEmail,
      subject: content.subject,
      html: content.html,
      attachments: [
        {
          filename: "reservation.ics",
          content: content.ical,
          contentType: `text/calendar; method=${content.icalMethod}`,
        },
      ],
    });
  }

  async sendWinBack(input: WinBackNotificationInput): Promise<void> {
    // Unlike the other senders, win-back must not report "sent" for an email that never left:
    // the caller records the send and starts a cooldown on it.
    if (!this.resend) throw new EmailNotConfiguredError();
    const safeGuestName = escapeHtml(input.guestName);
    const safeVenueName = escapeHtml(input.venueName);
    const rawBookAgainUrl = input.venueSlug
      ? buildVenueBookUrl(this.manageBaseUrl, input.venueSlug, "win_back")
      : null;
    const safeBookAgainUrl = rawBookAgainUrl ? sanitizeUrl(rawBookAgainUrl) : null;
    const copy = bookingCatalog(resolveGuestNoticeLocale(input.locale)).winBack;
    const bookAgainSection = safeBookAgainUrl
      ? `<p><a href="${escapeHtml(safeBookAgainUrl)}">${copy.bookAgain(safeVenueName)}</a></p>`
      : "";
    await this.send(
      {
        from: this.fromAddress,
        to: input.guestEmail,
        subject: copy.subject(input.guestName),
        html: `<p>${copy.hello(safeGuestName)}</p><p>${copy.body(safeVenueName)}</p>${bookAgainSection}`,
      },
      input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined
    );
  }

  async sendThankYouEmail(input: ThankYouEmailInput): Promise<void> {
    if (!this.resend) return;

    // Throw rather than send: an email whose only unsubscribe link points at a
    // host that cannot unsubscribe anyone is worse than no email, and a silent
    // skip here would be recorded as emailStatus=SENT by the post-visit
    // notifier. The rejection is what makes it FAILED instead.
    if (!this.publicApiBaseUrl) {
      throw new Error(
        "Refusing to send post-visit email: publicApiBaseUrl is not configured " +
          "(PUBLIC_API_BASE_URL), so the unsubscribe link cannot be built."
      );
    }

    const {
      guestEmail,
      guestFirstName,
      venueName,
      venueSlug,
      originHost,
      visitDate,
      feedbackUrl,
      feedbackToken,
      unsubscribeToken,
    } = input;

    const brand = this.brandFor(originHost ?? null);
    const locale = resolveGuestNoticeLocale(input.locale);
    const copy = bookingCatalog(locale).thankYou;
    const safeName = guestFirstName === null ? null : escapeHtml(guestFirstName);
    const safeVenueName = escapeHtml(venueName);
    const safeVisitDate = escapeHtml(longDate(visitDate, locale));
    const safeUnsubscribeUrl = escapeHtml(
      `${this.publicApiBaseUrl}/public/v1/guests/unsubscribe?token=${unsubscribeToken}`
    );

    const safeFeedbackUrl = feedbackUrl ? sanitizeUrl(feedbackUrl) : null;
    const feedbackSection = safeFeedbackUrl
      ? `<p>${copy.shareFeedback((text) => `<a href="${escapeHtml(safeFeedbackUrl)}">${text}</a>`)}</p>`
      : "";

    const privateFeedbackUrl = buildFeedbackUrl(brand.manageBaseUrl, feedbackToken);
    const privateFeedbackSection = `<p><a href="${escapeHtml(privateFeedbackUrl)}">${copy.privateFeedback}</a></p>`;

    const rawBookAgainUrl = venueSlug
      ? buildVenueBookUrl(brand.manageBaseUrl, venueSlug, "direct")
      : null;
    const safeBookAgainUrl = rawBookAgainUrl ? sanitizeUrl(rawBookAgainUrl) : null;
    const bookAgainSection = safeBookAgainUrl
      ? `<p><a href="${escapeHtml(safeBookAgainUrl)}">${copy.bookAgain(safeVenueName)}</a></p>`
      : "";

    const html = `<!DOCTYPE html>
<html lang="${locale.slice(0, 2)}">
<head><meta charset="UTF-8" /><title>${copy.title(safeVenueName)}</title></head>
<body style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">
  <h2>${copy.heading(safeName)}</h2>
  <p>${copy.visited(safeVenueName, safeVisitDate)}</p>
  <p>${copy.seeYouAgain}</p>
  ${bookAgainSection}
  ${privateFeedbackSection}
  ${feedbackSection}
  <hr style="margin-top:32px" />
  <p style="font-size:0.8em;color:#888">
    ${copy.unsubscribe((text) => `<a href="${safeUnsubscribeUrl}">${text}</a>`)}
  </p>
</body>
</html>`;

    await this.send({
      from: brand.fromAddress,
      to: guestEmail,
      subject: copy.subject(venueName),
      html,
    });
  }
}
