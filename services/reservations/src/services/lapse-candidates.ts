import type { Prisma } from "../generated/prisma/index.js";
import { inVenueTransaction, type VenueTransactionClient } from "./in-venue-transaction.js";

/** Visits before a guest has a cadence to lapse from. */
const LAPSE_MIN_VISIT_COUNT = 3;

/**
 * Drops guests already booked to come back: "it's been a while" would be wrong for them. Matched
 * on contact details as well as the guest link, which a public widget booking does not carry.
 */
export async function withoutUpcomingBooking<
  G extends { id: string; email: string | null; phone: string | null },
>(tx: Prisma.TransactionClient, venueId: string, guests: G[], now: Date): Promise<G[]> {
  const present = (values: (string | null)[]) => values.filter((v): v is string => Boolean(v));
  const upcoming = await tx.reservation.findMany({
    where: {
      venueId,
      status: { in: ["PENDING", "CONFIRMED"] },
      startTime: { gt: now },
      OR: [
        { guestId: { in: guests.map((g) => g.id) } },
        { guestEmail: { in: present(guests.map((g) => g.email)), mode: "insensitive" } },
        { guestPhone: { in: present(guests.map((g) => g.phone)) } },
      ],
    },
    select: { guestId: true, guestEmail: true, guestPhone: true },
  });
  const ids = new Set(present(upcoming.map((r) => r.guestId)));
  const emails = new Set(present(upcoming.map((r) => r.guestEmail)).map((e) => e.toLowerCase()));
  const phones = new Set(present(upcoming.map((r) => r.guestPhone)));
  return guests.filter(
    (g) =>
      !ids.has(g.id) &&
      !(g.email && emails.has(g.email.toLowerCase())) &&
      !(g.phone && phones.has(g.phone))
  );
}

/**
 * The guests a lapse scan looks at, with their completed visits. The one loader for the daily cron
 * and the on-demand list, so both leave out a guest who is already booked (#14393).
 */
export function findLapseCandidates(client: VenueTransactionClient, venueId: string) {
  return inVenueTransaction(client, venueId, async (tx) => {
    const guests = await tx.guest.findMany({
      where: {
        venueId,
        visitCount: { gte: LAPSE_MIN_VISIT_COUNT },
        lastVisit: { not: null },
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        communicationPreference: true,
        reservations: {
          where: { status: "COMPLETED" },
          select: { startTime: true },
          orderBy: { startTime: "asc" },
        },
      },
    });
    return withoutUpcomingBooking(tx, venueId, guests, new Date());
  });
}
