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
import type {
  ClosureSmsInput,
  SmsPort,
  SmsNotificationInput,
  TimeUpgradeSmsInput,
} from "./sms-port.js";
import { buildVenueBookUrl } from "./manage-url.js";
import type { CommunicationPreference } from "@mbe/types";

export interface NotificationDispatcherConfig {
  emailAdapter: NotificationPort;
  smsAdapter: SmsPort | null;
  /** Base URL for manage links in SMS messages. Required when smsAdapter is non-null. */
  smsManageBaseUrl?: string;
}

export type ReminderChannel = "email" | "sms";

export interface ReminderOptions {
  /** Channels already delivered on an earlier attempt — not re-sent on retry. */
  skipChannels?: readonly ReminderChannel[];
}

/**
 * Thrown when some reminder channels delivered and others failed. Carries the
 * delivered channels so the caller can record them and skip them on retry.
 */
export class PartialDeliveryError extends Error {
  constructor(
    readonly deliveredChannels: readonly ReminderChannel[],
    readonly failures: readonly unknown[]
  ) {
    super(`Reminder partially delivered; delivered: ${deliveredChannels.join(", ")}`);
    this.name = "PartialDeliveryError";
  }
}

/**
 * Dispatches notifications respecting guest communication preferences.
 *
 * - Transactional messages (confirmation, reminder, modified, cancelled) always sent
 *   via the appropriate channel(s) based on preference.
 * - Marketing messages (win-back, etc.) respect preference — skipped for
 *   transactional_only guests.
 * - email_only: email channel only
 * - sms_only: SMS channel only (transactional fallback: email if no phone)
 * - both: email + SMS
 * - transactional_only: email for transactional, no marketing
 *
 * sms_only email-fallback invariant:
 *   - Structural messages (confirmation, modified, cancelled) contain iCal/structured
 *     data that cannot travel via SMS — they ALWAYS email sms_only guests.
 *   - Reminders CAN travel via SMS but fall back to email when no SMS adapter
 *     is configured (requiresEmailFallback handles this).
 */
export class NotificationDispatcher {
  private readonly emailAdapter: NotificationPort;
  private readonly smsAdapter: SmsPort | null;
  private readonly smsManageBaseUrl: string;

  constructor(config: NotificationDispatcherConfig) {
    this.emailAdapter = config.emailAdapter;
    this.smsAdapter = config.smsAdapter;
    this.smsManageBaseUrl = config.smsManageBaseUrl ?? "";
  }

  /** Whether the email adapter is configured. Defaults to true when a port omits the flag. */
  get emailEnabled(): boolean {
    return this.emailAdapter.emailEnabled !== false;
  }

  /** Whether an SMS adapter is configured (closure notices skip SMS when not). */
  get smsEnabled(): boolean {
    return this.smsAdapter !== null;
  }

  /** Closure notice by email: transactional, channel already chosen by the caller. */
  async sendClosureEmail(input: ClosureEmailInput): Promise<void> {
    await this.emailAdapter.sendClosureNotice(input);
  }

  /** Closure notice by SMS. Rejects when no SMS adapter is configured. */
  async sendClosureSms(input: ClosureSmsInput): Promise<void> {
    if (!this.smsAdapter) throw new Error("SMS is not configured");
    await this.smsAdapter.sendClosureNotice(input);
  }

  /** Committed time-upgrade notice by email; returns provider acceptance receipt. */
  async sendTimeUpgradeEmail(input: TimeUpgradeEmailInput): Promise<ProviderDeliveryReceipt> {
    if (!this.emailAdapter.sendTimeUpgradeNotice) {
      throw new Error("Email adapter does not support time-upgrade notices");
    }
    return this.emailAdapter.sendTimeUpgradeNotice(input);
  }

  /** Walk-in waitlist "table is ready" email fallback (#13793). */
  async sendWaitlistTableReady(input: WaitlistTableReadyEmailInput): Promise<void> {
    if (!this.emailAdapter.sendWaitlistTableReady) {
      throw new Error("Email adapter does not support waitlist table-ready notices");
    }
    await this.emailAdapter.sendWaitlistTableReady(input);
  }

  /** Committed time-upgrade notice by SMS; returns provider acceptance receipt. */
  async sendTimeUpgradeSms(input: TimeUpgradeSmsInput): Promise<ProviderDeliveryReceipt> {
    if (!this.smsAdapter) throw new Error("SMS is not configured");
    if (!this.smsAdapter.sendTimeUpgradeNotice) {
      throw new Error("SMS adapter does not support time-upgrade notices");
    }
    return this.smsAdapter.sendTimeUpgradeNotice(input);
  }

  private toSmsInput(input: BookingNotificationInput): SmsNotificationInput {
    return {
      reservationId: input.reservationId,
      date: input.date,
      startTime: input.startTime,
      venueTimezone: input.venueTimezone,
      partySize: input.partySize,
      guestName: input.guestName,
      guestPhone: input.guestPhone ?? "",
      venueName: input.venueName,
      manageToken: input.manageToken,
      manageBaseUrl: this.smsManageBaseUrl,
      locale: input.locale,
    };
  }

  private shouldSendEmail(preference: CommunicationPreference): boolean {
    return (
      preference === "email_only" || preference === "both" || preference === "transactional_only"
    );
  }

  private shouldSendSms(preference: CommunicationPreference, guestPhone?: string | null): boolean {
    return (
      (preference === "sms_only" || preference === "both") &&
      this.smsAdapter !== null &&
      Boolean(guestPhone?.trim())
    );
  }

  /**
   * Returns true when an sms_only guest must receive a message via email
   * because SMS cannot be delivered (no SMS adapter configured, or the guest
   * has no phone number).
   *
   * Used for messages that CAN travel via SMS (e.g. reminders) — when the
   * SMS channel is unavailable, we fall back to email rather than silently
   * dropping the notification.
   */
  private requiresEmailFallback(
    preference: CommunicationPreference,
    guestPhone?: string | null
  ): boolean {
    return preference === "sms_only" && !this.shouldSendSms(preference, guestPhone);
  }

  /**
   * Booking confirmation — transactional, ALWAYS sent via email.
   *
   * The confirmation carries the iCal attachment — the primary value of a
   * booking confirmation — which cannot be embedded in an SMS. There is no
   * channel routing: no `channel`/`preference` parameter exists precisely
   * because the delivery channel is invariant (email-only). Callers that
   * resolve a channel for reminders MUST NOT thread it here.
   */
  async sendBookingConfirmation(emailInput: BookingNotificationInput): Promise<void> {
    await this.emailAdapter.sendBookingConfirmation(emailInput);
  }

  /**
   * Booking reminder — transactional, sent via channel(s) matching preference.
   *
   * Channels are settled independently. If nothing delivered, the first error
   * is rethrown (safe to retry everything). If some delivered and others
   * failed, a PartialDeliveryError names the delivered channels so the retry
   * can pass them back as `skipChannels` and never re-send them.
   */
  async sendBookingReminder(
    input: BookingNotificationInput,
    preference: CommunicationPreference,
    options: ReminderOptions = {}
  ): Promise<void> {
    const skip = new Set(options.skipChannels ?? []);
    const sends: { channel: ReminderChannel; promise: Promise<void> }[] = [];

    if (
      !skip.has("email") &&
      (this.shouldSendEmail(preference) || this.requiresEmailFallback(preference, input.guestPhone))
    ) {
      sends.push({ channel: "email", promise: this.emailAdapter.sendBookingReminder(input) });
    }

    if (!skip.has("sms") && this.shouldSendSms(preference, input.guestPhone)) {
      sends.push({
        channel: "sms",
        promise: this.smsAdapter!.sendBookingReminder(this.toSmsInput(input)),
      });
    }

    const results = await Promise.allSettled(sends.map((s) => s.promise));
    const failures = results.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
    if (failures.length === 0) return;
    if (failures.length === results.length) throw failures[0];

    const delivered = sends
      .filter((_, i) => results[i]!.status === "fulfilled")
      .map((s) => s.channel);
    throw new PartialDeliveryError(delivered, failures);
  }

  /** Booking modified — transactional. */
  async sendBookingModified(
    emailInput: BookingNotificationInput,
    preference: CommunicationPreference
  ): Promise<void> {
    if (this.shouldSendEmail(preference) || preference === "sms_only") {
      await this.emailAdapter.sendBookingModified(emailInput);
    }
  }

  /** Booking cancelled — transactional. */
  async sendBookingCancelled(
    emailInput: BookingNotificationInput,
    preference: CommunicationPreference
  ): Promise<void> {
    if (this.shouldSendEmail(preference) || preference === "sms_only") {
      await this.emailAdapter.sendBookingCancelled(emailInput);
    }
  }

  /** Win-back — marketing, skipped for transactional_only guests. */
  async sendWinBack(
    input: WinBackNotificationInput,
    preference: CommunicationPreference
  ): Promise<void> {
    if (preference === "transactional_only") return;
    if (this.shouldSendEmail(preference)) {
      await this.emailAdapter.sendWinBack(input);
    }
  }

  /**
   * Win-back via SMS fallback for phone-only or sms_only guests (#12879).
   * Skipped for transactional_only or email_only guests and when SMS is unconfigured.
   */
  async sendWinBackSms(
    input: {
      guestName: string;
      guestPhone: string;
      venueName: string;
      venueSlug?: string | null;
      locale?: string;
    },
    preference: CommunicationPreference
  ): Promise<void> {
    if (preference === "transactional_only") return;
    if (!this.shouldSendSms(preference, input.guestPhone)) return;
    const bookUrl = input.venueSlug
      ? buildVenueBookUrl(this.smsManageBaseUrl, input.venueSlug, "win_back")
      : this.smsManageBaseUrl;
    await this.smsAdapter!.sendWinbackMessage({
      guestName: input.guestName,
      guestPhone: input.guestPhone,
      venueName: input.venueName,
      manageBaseUrl: bookUrl,
      ...(input.locale ? { locale: input.locale } : {}),
    });
  }

  /** Post-visit thank-you — transactional, no preference routing needed. */
  async sendThankYouEmail(input: ThankYouEmailInput): Promise<void> {
    await this.emailAdapter.sendThankYouEmail(input);
  }
}
