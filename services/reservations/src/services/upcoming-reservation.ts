import type { Prisma } from "../generated/prisma/index.js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { getPhoneCountry } from "./venue-phone-country.js";

/** Statuses of a booking that is over or never happened: it does not hold a table. */
const SETTLED_STATUSES = ["CANCELLED", "NO_SHOW", "COMPLETED"] as const;

/** Not settled, and not yet ended. */
function stillHolds(now: Date) {
  return { status: { notIn: [...SETTLED_STATUSES] }, endTime: { gt: now } };
}

/**
 * The bookings that still hold one of `tableIds`: not settled, and not yet ended
 * (a seated party counts). The one rule behind refusing to delete a floor plan
 * and behind blocking a floor plan proposal.
 */
export function upcomingReservationWhere(
  tableIds: readonly string[],
  now: Date = new Date()
): Prisma.ReservationWhereInput {
  const ids = [...tableIds];
  return {
    OR: [
      { tableId: { in: ids } },
      { combination: { members: { some: { tableId: { in: ids } } } } },
    ],
    ...stillHolds(now),
  };
}

/**
 * Whether the guest is booked to come in (or is in now). Matched on contact details as well as the
 * guest link, which a public widget booking does not carry. A booking keeps its phone as typed, so
 * phones are compared here rather than in the query.
 */
export async function hasUpcomingGuestReservation(
  db: Pick<Prisma.TransactionClient, "reservation" | "venue">,
  guest: { id: string; venueId: string; email?: string | null; phone?: string | null },
  now: Date = new Date()
): Promise<boolean> {
  const email = guest.email?.toLowerCase();
  // Without the venue's country, a number typed with no country code matches nobody.
  const country = guest.phone ? await getPhoneCountry(db, guest.venueId) : null;
  const phone = normalizeGuestPhone(guest.phone, country);
  const bookings = await db.reservation.findMany({
    where: {
      venueId: guest.venueId,
      ...stillHolds(now),
      OR: [
        { guestId: guest.id },
        ...(guest.email
          ? [{ guestEmail: { in: [guest.email], mode: "insensitive" as const } }]
          : []),
        ...(phone ? [{ guestPhone: { not: null } }] : []),
      ],
    },
    select: { guestId: true, guestEmail: true, guestPhone: true },
  });
  return bookings.some(
    (b) =>
      b.guestId === guest.id ||
      (Boolean(email) && b.guestEmail?.toLowerCase() === email) ||
      (Boolean(phone) && normalizeGuestPhone(b.guestPhone, country) === phone)
  );
}
