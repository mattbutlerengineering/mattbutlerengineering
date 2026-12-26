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

/**
 * The name and contact a checkout books with: the guest record's, or only what the caller typed.
 * Never a mix. A typed email or phone that fills a gap in the record receives manage links and
 * messages that show the booking's details, so such a booking must hold nothing from the record
 * (the guest link is kept). A typed value for a field the record already has is ignored.
 */
export function checkoutDetails(
  record: Guest | null,
  typed: { name?: string; email?: string; phone?: string }
): { fromRecord: boolean; name?: string; email?: string; phone?: string } {
  const typedFillsGap =
    Boolean(typed.email && !record?.email) || Boolean(typed.phone && !record?.phone);
  if (!record || typedFillsGap) return { fromRecord: false, ...typed };
  return {
    fromRecord: true,
    name: record.name || typed.name,
    email: record.email || undefined,
    phone: record.phone || undefined,
  };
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
