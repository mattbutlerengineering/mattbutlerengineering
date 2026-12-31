import type { Prisma } from "../generated/prisma/index.js";
import type { CountryCode } from "libphonenumber-js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { inVenueTransaction, type VenueTransactionClient } from "./in-venue-transaction.js";
import { getPhoneCountry } from "./venue-phone-country.js";
import { detectLapse, LAPSE_GAPS } from "./lapse-detector.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Visits before a guest has a cadence to lapse from. */
const LAPSE_MIN_VISIT_COUNT = 3;

/**
 * Drops guests who are booked to come back, or who had a booking inside the window after which they
 * count as drifting away: "it's been a while" would be wrong for them. Matched on contact details
 * as well as the guest link, which a public widget booking does not carry. A past booking still
 * CONFIRMED counts, since a visit is often never marked complete (#14395). A booking keeps its
 * phone as typed, so phones are compared here rather than in the query.
 *
 * `avgFrequencyDays` holds each lapsing guest's usual gap; for a guest not in it only an upcoming
 * booking counts.
 */
export async function withoutRecentOrUpcomingBooking<
  G extends { id: string; email: string | null; phone: string | null },
>(
  tx: Prisma.TransactionClient,
  venueId: string,
  guests: G[],
  avgFrequencyDays: ReadonlyMap<string, number>,
  now: Date
): Promise<G[]> {
  const windowMs = (guestId: string) => (avgFrequencyDays.get(guestId) ?? 0) * LAPSE_GAPS * DAY_MS;
  const longestMs = guests.reduce((longest, g) => Math.max(longest, windowMs(g.id)), 0);
  const emails = guests.map((g) => g.email).filter((e): e is string => Boolean(e));
  const bookings = await tx.reservation.findMany({
    where: {
      venueId,
      status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
      startTime: { gt: new Date(now.getTime() - longestMs) },
      OR: [
        { guestId: { in: guests.map((g) => g.id) } },
        { guestEmail: { in: emails, mode: "insensitive" } },
        ...(guests.some((g) => g.phone) ? [{ guestPhone: { not: null } }] : []),
      ],
    },
    select: { guestId: true, guestEmail: true, guestPhone: true, status: true, startTime: true },
  });

  const country = await getPhoneCountry(tx, venueId);

  // The latest booking under each guest link, email and phone.
  const latest = new Map<string, number>();
  const note = (key: string, at: number) =>
    latest.set(key, Math.max(at, latest.get(key) ?? -Infinity));
  for (const b of bookings) {
    // Past its time, a booking that was never confirmed is not a visit.
    if (b.status === "PENDING" && b.startTime <= now) continue;
    for (const key of matchKeys(b.guestId, b.guestEmail, b.guestPhone, country)) {
      note(key, b.startTime.getTime());
    }
  }
  return guests.filter((g) => {
    const since = now.getTime() - windowMs(g.id);
    return !matchKeys(g.id, g.email, g.phone, country).some(
      (key) => (latest.get(key) ?? -Infinity) > since
    );
  });
}

function matchKeys(
  id: string | null,
  email: string | null,
  phone: string | null,
  country: CountryCode | null
): string[] {
  const digits = normalizeGuestPhone(phone, country);
  return [
    ...(id ? [`id:${id}`] : []),
    ...(email ? [`email:${email.toLowerCase()}`] : []),
    ...(digits ? [`phone:${digits}`] : []),
  ];
}

/** A Big Table event is one visit however many tables it had, or the usual gap looks too short. */
function oneVisitPerEvent<T extends { readonly eventId: string | null }>(visits: readonly T[]) {
  const seen = new Set<string>();
  return visits.filter(({ eventId }) => {
    if (!eventId) return true;
    if (seen.has(eventId)) return false;
    seen.add(eventId);
    return true;
  });
}

/**
 * The guests a lapse scan looks at, with their completed visits. The one loader for the daily cron
 * and the on-demand list, so both leave out a guest who is already booked (#14393) or dined
 * recently (#14395).
 */
export function findLapseCandidates(client: VenueTransactionClient, venueId: string) {
  return inVenueTransaction(client, venueId, async (tx) => {
    const rows = await tx.guest.findMany({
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
        unsubscribed: true,
        reservations: {
          where: { status: "COMPLETED" },
          select: { startTime: true, eventId: true },
          orderBy: { startTime: "asc" },
        },
      },
    });
    const guests = rows.map((g) => ({ ...g, reservations: oneVisitPerEvent(g.reservations) }));
    const avgFrequencyDays = new Map<string, number>();
    for (const g of guests) {
      const lapse = detectLapse(g.reservations.map((r) => r.startTime.toISOString()));
      if (lapse.isLapsing) avgFrequencyDays.set(g.id, lapse.avgFrequencyDays);
    }
    return withoutRecentOrUpcomingBooking(tx, venueId, guests, avgFrequencyDays, new Date());
  });
}
