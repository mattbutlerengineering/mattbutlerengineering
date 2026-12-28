import { createHmac } from "node:crypto";
import { getManageTokenConfig } from "../config/manage-token.js";
import { secureCompareHex } from "../lib/secure-compare.js";

const TOKEN_SECRET = getManageTokenConfig({
  nodeEnv: process.env.NODE_ENV,
  secret: process.env.MANAGE_TOKEN_SECRET,
}).secret;

const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** Follows the expiry of a link that was delivered by email. */
const EMAILED = "e";

interface ManageTokenFields {
  readonly reservationId: string;
  readonly guestEmail: string;
  /** The expiry in ms, with the `EMAILED` mark when there is one. */
  readonly expiry: string;
}

function sign({ reservationId, guestEmail, expiry }: ManageTokenFields): string {
  const payload = `${reservationId}:${guestEmail}:${expiry}`;
  const signature = createHmac("sha256", TOKEN_SECRET).update(payload).digest("hex");
  return Buffer.from(`${payload}:${signature}`).toString("base64url");
}

/** The fields of a link this service signed, or null for anything else. */
function read(token: string): ManageTokenFields | null {
  const parts = Buffer.from(token, "base64url").toString().split(":");
  if (parts.length < 4) return null;

  const signature = parts.pop()!;
  // Pop expiry from the right, shift reservationId from the left, then
  // rejoin whatever remains as the email. This handles RFC-valid emails
  // containing colons (e.g. "user:tag@example.com") without breaking the
  // HMAC payload reconstruction.
  const expiry = parts.pop()!;
  const reservationId = parts.shift()!;
  const guestEmail = parts.join(":");

  const expected = createHmac("sha256", TOKEN_SECRET)
    .update(`${reservationId}:${guestEmail}:${expiry}`)
    .digest("hex");
  return secureCompareHex(signature, expected) ? { reservationId, guestEmail, expiry } : null;
}

export function generateManageToken(reservationId: string, guestEmail: string): string {
  return sign({ reservationId, guestEmail, expiry: String(Date.now() + LIFETIME_MS) });
}

/**
 * The same link, marked as delivered by email. Only code that writes an email may call this: the
 * mark is the proof that whoever opens the link reads that mailbox. A link returned to the browser
 * or sent by text proves only that its holder typed the address.
 */
export function emailedManageToken(token: string): string {
  const fields = read(token);
  if (!fields || fields.expiry.endsWith(EMAILED)) return token;
  return sign({ ...fields, expiry: `${fields.expiry}${EMAILED}` });
}

/** An expired link still names its booking: its signature holds, so the caller may judge its age. */
export function verifyManageToken(token: string): {
  valid: boolean;
  expired?: boolean;
  emailed?: boolean;
  reservationId?: string;
  guestEmail?: string;
} {
  try {
    const fields = read(token);
    if (!fields) return { valid: false };

    const { reservationId, guestEmail, expiry } = fields;
    const booking = { emailed: expiry.endsWith(EMAILED), reservationId, guestEmail };
    if (Date.now() > parseInt(expiry, 10)) return { valid: false, expired: true, ...booking };

    return { valid: true, ...booking };
  } catch {
    return { valid: false };
  }
}
