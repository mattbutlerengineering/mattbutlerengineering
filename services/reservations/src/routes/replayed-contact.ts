import type { Reservation } from "@mbe/types";

/** The contact a public confirm request named. */
export interface TypedContact {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}

/**
 * Whether a replayed confirm (#15066) typed the booking's own contact. A first confirm may have
 * taken its contact from the guest record through a checkout link (#13902); a session id alone
 * does not show it, so anything the caller did not type again is withheld. Email matches
 * whatever its letter case, like every other email lookup (services/reservations/src/services/email-match.ts).
 */
export function typedTheBookingsContact(reservation: Reservation, typed: TypedContact): boolean {
  return (
    (reservation.guestName ?? null) === (typed.name ?? null) &&
    (reservation.guestEmail ?? "").toLowerCase() === (typed.email ?? "").toLowerCase() &&
    (reservation.guestPhone ?? null) === (typed.phone ?? null)
  );
}

/**
 * A replay reads the booking as it is now, so what staff wrote on it since the first confirm is
 * left out. A caller who did not type the booking's contact gets none of what the guest typed.
 */
export function replayedBooking(reservation: Reservation, withheld: boolean): Reservation {
  return {
    ...reservation,
    cancellationReason: null,
    cancellationNote: null,
    overrideReason: null,
    ...(withheld && {
      guestName: null,
      guestEmail: null,
      guestPhone: null,
      notes: null,
      occasion: null,
      seatingPreference: null,
    }),
  };
}
