import type { FastifyPluginAsync } from "fastify";
import type { ApiResponse, ProblemDetails, PublicReservationSource, Reservation } from "@mbe/types";
import { AppError, publicReservationBodyJsonSchema, resolveGuestNoticeLocale } from "@mbe/types";
import { generateManageToken } from "../services/manage-token.js";
import { resolveGuestLink } from "../services/guest-link.js";
import { withoutGuestLink } from "../services/serializers.js";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { decrementHoldCount } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";
import { typedTheBookingsContact } from "./replayed-contact.js";
import { verifiedMember } from "./public-member.js";
import { guestActor } from "../services/reservation-events.js";
import { sendPublicBookingRefusal } from "./booking-refusal.js";
import { resolveOriginHost } from "../config/host-brand.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { createHoldDepositVoider } from "../services/hold-deposit.js";
import { invalidGuestPhoneReason, missingRequiredContact } from "../services/booking-contact.js";

const SESSION_ID_HEADER = "x-session-id";

interface PublicReservationResponse {
  reservation: Reservation;
  manageToken: string;
}

export const publicReservationRoutes: FastifyPluginAsync = async (fastify) => {
  const holdDepositVoider = createHoldDepositVoider({
    deposits: fastify.services.depositService,
    payments: fastify.payments,
    logger: fastify.log,
  });

  fastify.post<{
    Params: { slug: string };
    Body: {
      holdId: string;
      guestName: string;
      guestEmail: string;
      guestPhone?: string;
      specialRequests?: string;
      locale?: string;
      source?: PublicReservationSource;
    };
    Reply: ApiResponse<PublicReservationResponse> | ProblemDetails;
  }>(
    "/:slug/reservations",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Create reservation from hold (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: publicReservationBodyJsonSchema,
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: (slug) =>
          new AppError("VENUE_NOT_FOUND", 404, `No venue found with slug '${slug}'.`),
        // The high-entropy sessionId minted at hold creation is this caller's
        // capability token and the only proof the hold is theirs — mirrors the
        // release path in public-holds.ts. Requiring it is what makes
        // confirmHold's SESSION_MISMATCH check run at all: calling confirmHold
        // without a sessionId skipped ownership entirely, so anyone who guessed a
        // live holdId could confirm another guest's hold under their own name.
        // It answers before the slug lookup, as it always did.
        before: (request) => {
          const sessionId = request.headers[SESSION_ID_HEADER];
          if (typeof sessionId !== "string" || sessionId.length === 0) {
            throw new AppError(
              "SESSION_REQUIRED",
              401,
              `Pass the hold's session ID via the ${SESSION_ID_HEADER} header to confirm it.`
            );
          }
        },
      },
      // ADR-026 §3.3 item 3: the venue is resolved through the SECURITY DEFINER
      // function rather than an unscoped `venues` read by slug, and the rest of
      // this booking (guest-link lookup, hold confirmation) runs inside that
      // venue's RLS context.
      async (request, reply, { venueId }) => {
        const { holdId, guestName, guestEmail, guestPhone, specialRequests, locale, source } =
          request.body;
        const ip = request.ip;
        // Validated in `before`.
        const sessionId = request.headers[SESSION_ID_HEADER] as string;

        const contactRefusal = await missingRequiredContact(venueId, { guestEmail, guestPhone });
        if (contactRefusal) throw new AppError("CONTACT_REQUIRED", 400, contactRefusal);

        // The schema only caps guestPhone's length (unlike guestEmail's z.email() format
        // check), so a malformed one must be refused here rather than reaching storage and
        // SMS delivery — mirrors public-holds.ts's hold-confirm check (#14000).
        const phoneRefusal = invalidGuestPhoneReason(guestPhone);
        if (phoneRefusal) throw new AppError("INVALID_GUEST_PHONE", 400, phoneRefusal);

        // Read-only recognition by the contact the guest typed — never by an id in the body,
        // which the schema does not declare and this handler never reads (SC12). Both lookups
        // run whenever their input is present, so a known contact costs the same as an unknown
        // one (SC11). Without a supplied id `resolveGuestLink` cannot reject, so the fallback
        // branch only keeps the union honest.
        const link = await resolveGuestLink({ venueId, guestEmail, guestPhone });

        // The manage token is minted once, for the confirmed reservation, and
        // used both in the confirmation email and in this response.
        let manageToken = "";
        // A booking that owes a deposit is confirmed only once it is authorised (ADR-040): this
        // door must not let a guest skip the payment the hold flow asks for.
        const depositRequired = await rebookRequiresDeposit(venueId, {
          guestEmail: guestEmail ?? null,
          guestPhone: guestPhone ?? null,
        });
        const member = await verifiedMember(request, venueId);
        const result = await fastify.transitions.confirmHold(
          {
            venueId,
            holdId,
            sessionId,
            replayBySession: true,
            depositRequired,
            voidDeposit: holdDepositVoider.voidDeposit,
            guestDetails: {
              guestName,
              guestEmail,
              guestPhone,
              notes: specialRequests,
              guestId: link.ok ? (link.guestId ?? undefined) : undefined,
            },
            actor: guestActor(link.ok ? link.guestId : null),
            memberEmail: member?.email,
            // Captured from the request so later guest emails brand by it (#7892).
            originHost: resolveOriginHost(request.headers.origin),
            // The widget's language, so later notices speak it; unsupported reads as en-US.
            locale: resolveGuestNoticeLocale(locale),
            // Channel attribution (#12879): explicit source wins, defaulting to direct for public bookings.
            source: source ?? "direct",
          },
          {
            door: "public-booking",
            manageToken: (reservation) =>
              (manageToken = generateManageToken(reservation.id, guestEmail)),
          }
        );

        if (!result.success) return sendPublicBookingRefusal(reply, result.refusal);

        // A replay consumed no hold, so it frees no slot under the per-IP cap.
        if (!result.replayed) decrementHoldCount(ip);
        const withheld =
          result.replayed === true &&
          !typedTheBookingsContact(result.reservation, {
            name: guestName,
            email: guestEmail,
            phone: guestPhone,
          });
        const reservation = withoutGuestLink(result.reservation);

        // The confirmation email (sent in the background by the transition)
        // gets the linked reservation; the caller never learns of the link.
        return reply.status(201).send({
          data: withheld
            ? {
                reservation: {
                  ...reservation,
                  guestName: null,
                  guestEmail: null,
                  guestPhone: null,
                },
                manageToken: "",
              }
            : { reservation, manageToken },
        });
      }
    )
  );
};
