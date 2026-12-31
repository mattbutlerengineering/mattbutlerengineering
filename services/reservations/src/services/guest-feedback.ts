import { createHmac, timingSafeEqual } from "node:crypto";
import type { GuestFeedbackContext, GuestFeedbackSubmit } from "@mbe/types";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import { toVenueLocalTime } from "../notifications/venue-time.js";
import { getManageTokenConfig } from "../config/manage-token.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { assembleRecoveryEvidence, summarizeFeedbackForRecoveryCase } from "./recovery-case.js";

const TOKEN_SECRET = getManageTokenConfig({
  nodeEnv: process.env.NODE_ENV,
  secret: process.env.MANAGE_TOKEN_SECRET,
}).secret;

/** A feedback link is worth following for a month after the visit. */
export const GUEST_FEEDBACK_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Prisma's unique-constraint violation code. */
const UNIQUE_VIOLATION = "P2002";

/** 22 base64url chars = 128 bits, enough to forge-proof while keeping the token short. */
const SIGNATURE_LENGTH = 22;

/**
 * Distinct domain prefix: manage, unsubscribe and waitlist tokens never verify
 * here. The signature is base64url so the whole token stays under Fastify's
 * 100-character `maxParamLength` for a cuid reservation id.
 */
function sign(reservationId: string, expiry: string): string {
  return createHmac("sha256", TOKEN_SECRET)
    .update(`guest-feedback:${reservationId}:${expiry}`)
    .digest("base64url")
    .slice(0, SIGNATURE_LENGTH);
}

function signaturesMatch(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Capability to read and answer feedback for ONE reservation. */
export function generateFeedbackToken(reservationId: string, now: number = Date.now()): string {
  const expiry = Math.floor((now + GUEST_FEEDBACK_TOKEN_TTL_MS) / 1000).toString(36);
  return `${reservationId}.${expiry}.${sign(reservationId, expiry)}`;
}

export type VerifyFeedbackTokenResult =
  | { valid: true; reservationId: string }
  | { valid: false; reason: "malformed" | "invalid" | "expired" };

export function verifyFeedbackToken(
  token: string,
  now: number = Date.now()
): VerifyFeedbackTokenResult {
  const parts = token.split(".");
  if (parts.length !== 3) return { valid: false, reason: "malformed" };
  const [reservationId, expiry, signature] = parts as [string, string, string];
  if (!reservationId || !signaturesMatch(signature, sign(reservationId, expiry))) {
    return { valid: false, reason: "invalid" };
  }
  if (!(parseInt(expiry, 36) * 1000 > now)) return { valid: false, reason: "expired" };
  return { valid: true, reservationId };
}

/** Raised when feedback was already submitted for the reservation. */
export class DuplicateGuestFeedbackError extends Error {
  constructor() {
    super("Feedback was already submitted for this reservation.");
    this.name = "DuplicateGuestFeedbackError";
  }
}

/** The venue-local day of `startTime`; the service day if the venue's zone cannot be read. */
function arrivalDay(startTime: Date, timeZone: string, serviceDay: string): string {
  try {
    return toVenueLocalTime(startTime.toISOString(), timeZone, serviceDay).date;
  } catch {
    return serviceDay;
  }
}

export function createGuestFeedbackService(client: PrismaClient = prisma) {
  return {
    /** Safe read model: venue name/slug, visit date, submitted flag. Zero guest PII. */
    async getContext(venueId: string, reservationId: string): Promise<GuestFeedbackContext | null> {
      return inVenueTransaction(client, venueId, async (tx) => {
        const reservation = await tx.reservation.findFirst({
          where: { id: reservationId, venueId },
          select: {
            id: true,
            date: true,
            startTime: true,
            venue: { select: { name: true, slug: true, ianaTimezone: true } },
          },
        });
        if (!reservation?.venue) return null;
        const existing = await tx.guestFeedback.findUnique({
          where: { reservationId },
          select: { id: true },
        });
        return {
          venueName: reservation.venue.name,
          venueSlug: reservation.venue.slug,
          // The day the guest arrived, as the post-visit email dates it, not the service day.
          visitDate: arrivalDay(
            reservation.startTime,
            reservation.venue.ianaTimezone,
            reservation.date.toISOString().slice(0, 10)
          ),
          submitted: existing !== null,
        };
      });
    },

    /** Inserts one feedback row; the unique reservation id makes a second submit a 409. */
    async submit(
      venueId: string,
      reservationId: string,
      input: GuestFeedbackSubmit
    ): Promise<"created" | "not_found"> {
      try {
        return await inVenueTransaction(client, venueId, async (tx) => {
          const reservation = await tx.reservation.findFirst({
            where: { id: reservationId, venueId },
            select: { id: true },
          });
          if (!reservation) return "not_found" as const;
          const feedback = await tx.guestFeedback.create({
            data: {
              venueId,
              reservationId,
              rating: input.rating,
              tags: input.tags ?? [],
              comment: input.comment ?? null,
            },
          });
          if (input.rating <= 3) {
            const { snapshot } = await assembleRecoveryEvidence(tx, {
              venueId,
              reservationId,
              feedback,
            });
            await tx.recoveryCase.create({
              data: {
                venueId,
                status: "OPEN",
                source: "FEEDBACK",
                reservationId,
                feedbackId: feedback.id,
                summary: summarizeFeedbackForRecoveryCase(input),
                evidenceSnapshot: snapshot as unknown as Prisma.InputJsonValue,
              },
            });
          }
          return "created" as const;
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw new DuplicateGuestFeedbackError();
        }
        throw error;
      }
    },
  };
}

export const guestFeedbackService = createGuestFeedbackService();
