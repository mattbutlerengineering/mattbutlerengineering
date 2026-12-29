import { createRequire } from "node:module";
import { TwilioSmsAdapter } from "../notifications/index.js";
import type { SmsPort } from "../notifications/index.js";
import { withVenuePhoneCountry } from "../notifications/venue-phone-sms.js";
import { getPhoneCountry } from "./venue-phone-country.js";

// This service runs as an ES module, where a bare `require` only exists under vitest (#14735).
const require = createRequire(import.meta.url);

/**
 * How long one try may take. A try that runs out is not repeated (`twilio-sms-adapter.ts`), so it
 * ends inside the job worker's 60-second lease; past that, a second server sends the same text.
 */
const SMS_TRY_TIMEOUT_MS = 30_000;

/**
 * The one place a Twilio sender is built, so every guest text goes to the number with the
 * venue's country code (#14721, #14734). Null when Twilio is not configured.
 */
export function createSmsSender(): SmsPort | null {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) return null;
  return withVenuePhoneCountry(
    new TwilioSmsAdapter({
      client: require("twilio")(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, {
        timeout: SMS_TRY_TIMEOUT_MS,
      }) as never,
      fromNumber: TWILIO_FROM_NUMBER,
    }),
    async (venueId) => getPhoneCountry((await import("./database.js")).prisma, venueId)
  );
}
