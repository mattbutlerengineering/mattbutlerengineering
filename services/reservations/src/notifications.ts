import { Resend } from "resend";
import {
  ResendNotificationAdapter,
  TwilioSmsAdapter,
  NotificationDispatcher,
} from "./notifications/index.js";
import type { ResendClient } from "./notifications/resend-adapter.js";
import { getPublicApiBaseUrlConfig } from "./config/public-api-base-url.js";
import { resolveManageBaseUrl } from "./config/manage-base-url.js";
import { createHostBrandResolver } from "./config/host-brand.js";
import { escapeHtml } from "./notifications/sanitize.js";

/**
 * Reads Resend env vars once and constructs a ResendNotificationAdapter.
 * Single source of truth for RESEND_API_KEY / EMAIL_FROM / MANAGE_BASE_URL /
 * PUBLIC_API_BASE_URL. Returns the adapter regardless of whether the API key is
 * set — the adapter no-ops on sends when resend is null (key missing).
 *
 * MANAGE_BASE_URL is the WEB origin (the manage/cancel/modify page);
 * PUBLIC_API_BASE_URL is the API origin (the unsubscribe endpoint). They are
 * two different destinations and are now declared explicitly in
 * infrastructure/pulumi/index.ts rather than inferred from each other (#4517).
 * PUBLIC_API_BASE_URL deliberately has no code default — see
 * ./config/public-api-base-url.js.
 */
export function createResendAdapter(): ResendNotificationAdapter {
  const resendClient = process.env.RESEND_API_KEY
    ? (new Resend(process.env.RESEND_API_KEY) as unknown as ResendClient)
    : null;

  const { baseUrl: publicApiBaseUrl } = getPublicApiBaseUrlConfig({
    baseUrl: process.env.PUBLIC_API_BASE_URL,
    emailEnabled: resendClient !== null,
  });

  return new ResendNotificationAdapter({
    resend: resendClient,
    fromAddress: process.env.EMAIL_FROM ?? "reservations@mattbutlerengineering.com",
    manageBaseUrl: resolveManageBaseUrl(process.env),
    publicApiBaseUrl,
    // Brands confirmation/reminder/modified/cancelled/closure emails by the
    // booking's origin host (#7892), always on the verified sending domain.
    brandFor: createHostBrandResolver(process.env),
  });
}

/**
 * Creates the default NotificationDispatcher backed by Resend (email)
 * and optionally Twilio (SMS). Reads env vars once at creation time.
 */
export function createNotificationPort(): NotificationDispatcher {
  const emailAdapter = createResendAdapter();

  const smsAdapter =
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_FROM_NUMBER
      ? new TwilioSmsAdapter({
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          client: require("twilio")(
            process.env.TWILIO_ACCOUNT_SID,
            process.env.TWILIO_AUTH_TOKEN
          ) as never,
          fromNumber: process.env.TWILIO_FROM_NUMBER,
        })
      : null;

  return new NotificationDispatcher({
    emailAdapter,
    smsAdapter,
    smsManageBaseUrl: resolveManageBaseUrl(process.env),
  });
}

export interface EventRequestOwnerNotice {
  /** The venue's `settings.ownerNotificationEmail`; nothing is sent when absent. */
  to: string | undefined;
  venueName: string;
  request: {
    guestName: string;
    guestEmail: string;
    partySize: number;
    requestedDate: string;
    occasion?: string | undefined;
    budgetBand?: string | undefined;
    notes?: string | undefined;
  };
}

/**
 * Tells the owner a guest requested an event (The Big Table, #11811). Guest text
 * is escaped; the caller decides what a failure means (request creation must not fail).
 */
export async function notifyOwnerOfEventRequest(
  dispatcher: Pick<NotificationDispatcher, "sendClosureEmail">,
  notice: EventRequestOwnerNotice
): Promise<void> {
  if (!notice.to) return;
  const { request, venueName } = notice;
  const rows: Array<[string, string | undefined]> = [
    ["Guest", `${request.guestName} (${request.guestEmail})`],
    ["Party size", String(request.partySize)],
    ["Date", request.requestedDate],
    ["Occasion", request.occasion],
    ["Budget", request.budgetBand],
    ["Notes", request.notes],
  ];
  const items = rows
    .filter((row): row is [string, string] => Boolean(row[1]))
    .map(([label, value]) => `<li><strong>${label}:</strong> ${escapeHtml(value)}</li>`)
    .join("");
  await dispatcher.sendClosureEmail({
    to: notice.to,
    subject: `New event request for ${request.partySize} at ${venueName}`,
    html: `<p>A guest requested an event at ${escapeHtml(venueName)}.</p><ul>${items}</ul>`,
  });
}
