import { createHmac } from "crypto";
import { getManageTokenConfig } from "../config/manage-token.js";
import { secureCompareHex } from "../lib/secure-compare.js";
import { PAYMENT_HOLD_MINUTES } from "./hold-expiry.js";

const TOKEN_SECRET = getManageTokenConfig({
  nodeEnv: process.env.NODE_ENV,
  secret: process.env.MANAGE_TOKEN_SECRET,
}).secret;

// A key of its own, derived from the manage-token secret: no signature made with that secret
// (manage, waitlist, ...) verifies here, and none made here verifies there.
const SIGNING_KEY = createHmac("sha256", TOKEN_SECRET)
  .update("mbe:guest-checkout-token:v1")
  .digest();

const PREFIX = "gc1";

/** Ceiling on a token's life, whatever the hold claims. */
export const GUEST_CHECKOUT_TOKEN_MAX_TTL_MS = 2 * 60 * 60 * 1000;

interface Binding {
  readonly venueId: string;
  readonly holdId: string;
}

const sign = (payload: string): string =>
  createHmac("sha256", SIGNING_KEY).update(payload).digest("hex");

/**
 * Says who a hold is for, on the hosted checkout page (#13902). It lasts as long as the hold can:
 * its expiry plus the one payment extension (ADR-040).
 */
export function generateGuestCheckoutToken(
  { venueId, holdId, guestId }: Binding & { readonly guestId: string },
  holdExpiresAt: string,
  now: number = Date.now()
): string {
  const holdEnds = Date.parse(holdExpiresAt);
  const expiry = Number.isNaN(holdEnds)
    ? now
    : Math.min(holdEnds + PAYMENT_HOLD_MINUTES * 60_000, now + GUEST_CHECKOUT_TOKEN_MAX_TTL_MS);
  const payload = Buffer.from(JSON.stringify([venueId, holdId, guestId, expiry])).toString(
    "base64url"
  );
  return `${PREFIX}.${payload}.${sign(payload)}`;
}

export function verifyGuestCheckoutToken(
  token: string,
  binding: Binding,
  now: number = Date.now()
): { valid: false } | { valid: true; guestId: string } {
  const [prefix, payload, signature, ...rest] = token.split(".");
  if (prefix !== PREFIX || !payload || !signature || rest.length > 0) return { valid: false };
  if (!secureCompareHex(signature, sign(payload))) return { valid: false };

  // Only this module signs with SIGNING_KEY, so a verified payload has the shape written above.
  const [venueId, holdId, guestId, expiry] = JSON.parse(
    Buffer.from(payload, "base64url").toString()
  ) as [string, string, string, number];
  if (venueId !== binding.venueId || holdId !== binding.holdId || !(expiry > now)) {
    return { valid: false };
  }
  return { valid: true, guestId };
}
