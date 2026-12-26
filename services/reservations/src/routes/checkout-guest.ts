import type { FastifyReply, FastifyRequest } from "fastify";
import type { Guest } from "@mbe/types";
import { createProblemDetails, GUEST_CHECKOUT_TOKEN_HEADER } from "@mbe/types";
import { verifyGuestCheckoutToken } from "../services/guest-checkout-token.js";

/**
 * Who the server says is checking out this hold (#13902). `guest: null` is an ordinary booking
 * with no token. A token that does not verify for this venue and hold, or names a guest this venue
 * does not have, is `invalid`: it is never downgraded to an anonymous booking.
 *
 * Must run inside the venue's RLS context.
 */
export async function readCheckoutGuest(
  request: FastifyRequest,
  { venueId, holdId }: { venueId: string; holdId: string }
): Promise<{ invalid: true } | { invalid: false; guest: Guest | null }> {
  const header = request.headers[GUEST_CHECKOUT_TOKEN_HEADER];
  if (header === undefined) return { invalid: false, guest: null };

  const verdict =
    typeof header === "string"
      ? verifyGuestCheckoutToken(header, { venueId, holdId })
      : { valid: false as const };
  if (!verdict.valid) return { invalid: true };

  const guest = await request.server.services.guestService.getById(verdict.guestId);
  if (!guest || guest.venueId !== venueId) return { invalid: true };
  return { invalid: false, guest };
}

export function sendInvalidGuestLink(reply: FastifyReply) {
  return reply
    .status(403)
    .send(
      createProblemDetails(
        403,
        "Forbidden",
        "This checkout link has expired or is not valid for this booking. Ask for a new link.",
        undefined,
        undefined,
        { code: "GUEST_LINK_INVALID" }
      )
    );
}
