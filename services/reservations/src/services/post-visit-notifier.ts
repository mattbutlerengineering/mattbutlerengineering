import { createHmac, timingSafeEqual } from "crypto";
import {
  POST_VISIT_DELAY_HOURS_DEFAULT,
  POST_VISIT_DELAY_HOURS_MAX,
  POST_VISIT_DELAY_HOURS_MIN,
  type CommunicationPreference,
} from "@mbe/types";
import type { ThankYouEmailInput } from "../notifications/index.js";
import { toVenueLocalTime } from "../notifications/venue-time.js";
import { canContact } from "./contact-policy.js";
import { generateFeedbackToken } from "./guest-feedback.js";
import { isProfileEmail } from "./guest-profile-email.js";
import { getUnsubscribeTokenConfig } from "../config/unsubscribe-token.js";

const HOUR_MS = 60 * 60 * 1000;

/**
 * Resolves the post-visit email delay (ms) from `Venue.settings.postVisitDelayHours`.
 * Defaults to 3 hours when absent or non-finite; bounds finite values to 1..48 hours.
 */
export function resolvePostVisitDelayMs(settings: unknown): number {
  const raw =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).postVisitDelayHours
      : undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return POST_VISIT_DELAY_HOURS_DEFAULT * HOUR_MS;
  }
  const bounded = Math.min(
    POST_VISIT_DELAY_HOURS_MAX,
    Math.max(POST_VISIT_DELAY_HOURS_MIN, Math.round(raw))
  );
  return bounded * HOUR_MS;
}

/**
 * Formats a reservation's visit date (`YYYY-MM-DD`) in the venue's IANA timezone
 * so late-night bookings near UTC midnight display the local service day (#13682).
 * Falls back to `fallbackDate` if the stored timezone or timestamp cannot be parsed.
 */
export function formatVisitDateInTimezone(
  startTime: string,
  ianaTimezone: string,
  fallbackDate: string
): string {
  try {
    return toVenueLocalTime(startTime, ianaTimezone, fallbackDate).date;
  } catch {
    return fallbackDate;
  }
}

const UNSUBSCRIBE_SECRET = getUnsubscribeTokenConfig({
  nodeEnv: process.env.NODE_ENV,
  secret: process.env.UNSUBSCRIBE_TOKEN_SECRET,
}).secret;

// ─── HMAC token for unsubscribe links ────────────────────────────────────────

/**
 * Generates a permanent (no expiry) HMAC-signed token containing the guestId.
 * Unsubscribe tokens do not expire — they are per-guest identifiers.
 */
export function generateUnsubscribeToken(guestId: string): string {
  if (!guestId) throw new Error("guestId is required");
  const signature = createHmac("sha256", UNSUBSCRIBE_SECRET).update(guestId).digest("hex");
  return Buffer.from(`${guestId}:${signature}`).toString("base64url");
}

export function verifyUnsubscribeToken(token: string): { valid: boolean; guestId?: string } {
  try {
    if (!token) return { valid: false };
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const colonIndex = decoded.lastIndexOf(":");
    if (colonIndex < 1) return { valid: false };

    const guestId = decoded.slice(0, colonIndex);
    const signature = decoded.slice(colonIndex + 1);
    if (!guestId || !signature) return { valid: false };
    if (!/^[0-9a-f]{64}$/.test(signature)) return { valid: false };

    const expected = createHmac("sha256", UNSUBSCRIBE_SECRET).update(guestId).digest("hex");

    // Constant-time compare to prevent timing attacks
    const sigBuf = Buffer.from(signature, "hex");
    const expBuf = Buffer.from(expected, "hex");
    if (sigBuf.length !== expBuf.length) return { valid: false };
    if (!timingSafeEqual(sigBuf, expBuf)) return { valid: false };

    return { valid: true, guestId };
  } catch {
    return { valid: false };
  }
}

// ─── Post-visit notifier ──────────────────────────────────────────────────────

export type { ThankYouEmailInput };

export interface PostVisitNotifierDeps {
  sendThankYouEmail(input: ThankYouEmailInput): Promise<void>;
  updateReservationEmailStatus(reservationId: string, status: "SENT" | "FAILED"): Promise<void>;
  updateGuestUnsubscribed(guestId: string): Promise<void>;
  findGuestEmail(guestId: string): Promise<string | null>;
}

export interface PostVisitEmailInput {
  reservationId: string;
  guestId: string | null;
  guestEmail: string | null;
  guestFirstName: string | null;
  unsubscribed: boolean;
  communicationPreference?: CommunicationPreference | null;
  venueName: string;
  venueSlug?: string | null;
  originHost?: string | null;
  venuePostVisitEmailEnabled: boolean;
  visitDate: string;
  feedbackUrl: string | null;
  /** The language the guest booked in; absent or unsupported means en-US (#14763). */
  locale?: string;
}

export interface PostVisitNotifier {
  sendPostVisitEmail(input: PostVisitEmailInput): Promise<void>;
}

/** Minimal interface: only the method createDefaultPostVisitNotifier needs. */
interface ThankYouSender {
  sendThankYouEmail(input: ThankYouEmailInput): Promise<void>;
}

/**
 * Creates the production PostVisitNotifier backed by the provided notification sender
 * and Prisma for DB updates. Accepts the already-constructed dispatcher from app.ts,
 * eliminating the lazy-import workaround previously needed to avoid circular deps.
 */
export function createDefaultPostVisitNotifier(notifier: ThankYouSender): PostVisitNotifier {
  return createPostVisitNotifier({
    sendThankYouEmail: (input) => notifier.sendThankYouEmail(input),
    async updateReservationEmailStatus(reservationId, status) {
      const { prisma } = await import("./database.js");
      await prisma.reservation.update({
        where: { id: reservationId },
        data: { emailStatus: status },
      });
    },
    async updateGuestUnsubscribed(guestId) {
      const { prisma } = await import("./database.js");
      await prisma.guest.update({
        where: { id: guestId },
        data: { unsubscribed: true },
      });
    },
    async findGuestEmail(guestId) {
      const { prisma } = await import("./database.js");
      const guest = await prisma.guest.findUnique({
        where: { id: guestId },
        select: { email: true },
      });
      return guest?.email ?? null;
    },
  });
}

export function createPostVisitNotifier(deps: PostVisitNotifierDeps): PostVisitNotifier {
  const { sendThankYouEmail, updateReservationEmailStatus, findGuestEmail } = deps;

  return {
    async sendPostVisitEmail(input: PostVisitEmailInput): Promise<void> {
      const {
        reservationId,
        guestId,
        guestEmail,
        guestFirstName,
        unsubscribed,
        communicationPreference,
        venueName,
        venueSlug,
        originHost,
        venuePostVisitEmailEnabled,
        visitDate,
        feedbackUrl,
        locale,
      } = input;

      // Gate checks — skip silently when conditions not met
      if (!venuePostVisitEmailEnabled) return;
      if (!guestEmail) return;
      // Marketing-class message: unsubscribed guests and transactional_only
      // preferences are gated by contact-policy.ts.
      if (
        !canContact(
          {
            unsubscribed,
            ...(communicationPreference !== undefined ? { communicationPreference } : {}),
          },
          "marketing"
        )
      ) {
        return;
      }

      // The unsubscribe token changes the profile's preference, so it goes only to the profile's
      // own email. Without one this marketing message has no working opt-out, so it is not sent.
      if (!guestId || !isProfileEmail(await findGuestEmail(guestId), guestEmail)) return;
      const unsubscribeToken = generateUnsubscribeToken(guestId);

      try {
        await sendThankYouEmail({
          guestEmail,
          guestFirstName,
          venueName,
          ...(venueSlug !== undefined ? { venueSlug } : {}),
          ...(originHost !== undefined ? { originHost } : {}),
          visitDate,
          feedbackUrl,
          feedbackToken: generateFeedbackToken(reservationId),
          unsubscribeToken,
          ...(locale !== undefined ? { locale } : {}),
        });
      } catch {
        await updateReservationEmailStatus(reservationId, "FAILED");
        return;
      }
      await updateReservationEmailStatus(reservationId, "SENT");
    },
  };
}
