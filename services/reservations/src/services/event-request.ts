import type { EventRequestBody } from "@mbe/types/schemas";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** A repeat of the same submission inside this window is a double-click, not a second request. */
const DEDUPE_WINDOW_MS = 60_000;

export interface CreateEventRequestInput extends EventRequestBody {
  venueId: string;
}

export interface EventRequestCreated {
  request: { id: string; status: "NEW" };
  /** False when an identical submission moments ago already stored the row. */
  created: boolean;
}

/**
 * The Big Table (#11562): a guest's request for a party larger than the venue maximum.
 * Runs in the venue's RLS context; the caller resolves `venueId` from the slug.
 */
export const eventRequestService = {
  async create(input: CreateEventRequestInput): Promise<EventRequestCreated> {
    const { venueId, requestedDate, guestEmail: rawEmail, ...rest } = input;
    const guestEmail = rawEmail.trim().toLowerCase();
    const date = new Date(`${requestedDate}T00:00:00.000Z`);

    return inVenueTransaction(prisma, venueId, async (tx) => {
      // No unique key can express "same submission within seconds", so concurrent
      // double-clicks serialize on a transaction-scoped lock before the lookup.
      const lockKey = `event-request:${venueId}:${guestEmail}:${requestedDate}:${rest.partySize}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const existing = await tx.eventRequest.findFirst({
        where: {
          venueId,
          guestEmail,
          requestedDate: date,
          partySize: rest.partySize,
          createdAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
        },
        select: { id: true, status: true },
      });
      if (existing) return { request: { id: existing.id, status: "NEW" }, created: false };

      const row = await tx.eventRequest.create({
        data: { venueId, guestEmail, requestedDate: date, ...rest },
        select: { id: true, status: true },
      });
      return { request: { id: row.id, status: "NEW" }, created: true };
    });
  },
};
