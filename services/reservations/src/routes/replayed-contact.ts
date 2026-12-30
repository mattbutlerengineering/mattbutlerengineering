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
 * does not show it, so anything the caller did not type again is withheld.
 */
export function typedTheBookingsContact(reservation: Reservation, typed: TypedContact): boolean {
  return (
    (reservation.guestName ?? null) === (typed.name ?? null) &&
    (reservation.guestEmail ?? null) === (typed.email ?? null) &&
    (reservation.guestPhone ?? null) === (typed.phone ?? null)
  );
}
