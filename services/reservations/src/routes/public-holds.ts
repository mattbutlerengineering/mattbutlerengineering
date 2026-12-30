import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type {
  ApiResponse,
  Occasion,
  PublicReservationSource,
  Reservation,
  ReservationHold,
  SeatingPreference,
} from "@mbe/types";
import {
  createProblemDetails,
  publicHoldBodyJsonSchema,
  publicHoldConfirmBodyJsonSchema,
  resolveGuestNoticeLocale,
} from "@mbe/types";
import { randomUUID } from "crypto";
import { validateDateString } from "@mbe/database";
import { generateManageToken } from "../services/manage-token.js";
import { withoutGuestLink } from "../services/serializers.js";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";
import { replayedBooking, typedTheBookingsContact } from "./replayed-contact.js";
import { verifiedMember } from "./public-member.js";
import { bookingBeingChanged } from "./manage-token-scope.js";
import {
  getActiveHoldCount,
  incrementHoldCount,
  decrementHoldCount,
  MAX_ACTIVE_HOLDS,
} from "../middleware/public-rate-limit.js";
import { resolveGuestLink } from "../services/guest-link.js";
import { guestActor } from "../services/reservation-events.js";
import { sendBookingRefusal, PUBLIC_CONFIRM_VIEW, PUBLIC_HOLD_VIEW } from "./booking-refusal.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { resolveOriginHost } from "../config/host-brand.js";
import { createHoldDepositVoider } from "../services/hold-deposit.js";
import {
  invalidGuestPhoneReason,
  missingRequiredContact,
  requiredContactGaps,
} from "../services/booking-contact.js";
import { checkoutDetails, readCheckoutGuest, sendInvalidGuestLink } from "./checkout-guest.js";
import { notifyHoldsReleased } from "../services/hold-expiry.js";

const SESSION_ID_HEADER = "x-session-id";

/**
 * Every public hold route names its venue by slug (resolved server-side by
 * `publicVenueScoped`, ADR-026 §3.3 item 3), never a client-supplied
 * `venueId`. An unknown slug keeps this route family's own 404 bytes.
 */
const venueNotFound = (slug: string) => ({
  title: "Venue Not Found",
  detail: `No venue found with slug '${slug}'.`,
});

/**
 * The high-entropy sessionId returned at hold creation is the caller's
 * capability token. Requiring it prevents one guest from reading, releasing or
 * confirming another guest's hold — the hold id itself is a low-entropy,
 * guessable cuid and must not be treated as proof of ownership.
 *
 * Returns the session id, or `null` having already replied 401.
 */
function readSessionId(request: FastifyRequest, reply: FastifyReply, verb: string): string | null {
  const sessionId = request.headers[SESSION_ID_HEADER];
  if (typeof sessionId !== "string" || sessionId.length === 0) {
    reply.status(401).send({
      type: "https://httpproblems.com/http-status/401",
      title: "Unauthorized",
      status: 401,
      detail: `Pass the hold's session ID via the ${SESSION_ID_HEADER} header to ${verb} it.`,
    });
    return null;
  }
  return sessionId;
}

/** The session id `readSessionId` already validated in `before`. */
function sessionIdOf(request: FastifyRequest): string {
  return request.headers[SESSION_ID_HEADER] as string;
}

/**
 * A checkout token's holder is shown no name or contact taken from the guest record (#13902), and
 * gets no manage token for one: the token carries the email in readable form, so it reaches the
 * guest in the confirmation email instead.
 */
function publicConfirmation(
  reservation: Reservation,
  manageToken: string | undefined,
  fromRecord: boolean
) {
  if (!fromRecord) return { data: reservation, manageToken };
  return { data: { ...reservation, guestName: null, guestEmail: null, guestPhone: null } };
}

export const publicHoldRoutes: FastifyPluginAsync = async (fastify) => {
  const { holdService, depositService, floorPlanSectionService } = fastify.services;
  const holdDepositVoider = createHoldDepositVoider({
    deposits: depositService,
    payments: fastify.payments,
    logger: fastify.log,
  });

  fastify.post<{
    Params: { slug: string };
    Body: {
      date: string;
      startTime: string;
      experienceId?: string;
      acceptedDeparture?: string;
      partySize: number;
      tableId?: string;
      sectionId?: string;
    };
    Reply: ApiResponse<ReservationHold> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/holds",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Create a reservation hold (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: publicHoldBodyJsonSchema,
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: venueNotFound,
        // The per-IP cap answers before the slug lookup, as it always did.
        before: (request, reply) =>
          getActiveHoldCount(request.ip) >= MAX_ACTIVE_HOLDS
            ? reply
                .status(429)
                .send(
                  createProblemDetails(
                    429,
                    "Too Many Holds",
                    `Maximum ${MAX_ACTIVE_HOLDS} active holds per session.`
                  )
                )
            : undefined,
      },
      async (request, reply, { venueId }) => {
        const { date, startTime, partySize, tableId, sectionId, experienceId, acceptedDeparture } =
          request.body;
        // `publicHoldBodyJsonSchema`'s `date` is Ajv's shape-only pattern
        // (YYYY-MM-DD), which also matches a day the calendar does not have
        // (e.g. "2026-02-31"). Reject that here, before `holdService.create`
        // builds `new Date(date)`, which silently rolls such a date into the
        // next real day instead of throwing — letting a hold persist against
        // a day its own availability check never ran.
        const dateResult = validateDateString(date);
        if (!dateResult.valid) {
          return reply.status(400).send(createProblemDetails(400, "Bad Request", dateResult.error));
        }
        if (sectionId) {
          const selectable = await floorPlanSectionService.isPublicSelectableSection(
            venueId,
            sectionId
          );
          if (!selectable) {
            return reply
              .status(404)
              .send(
                createProblemDetails(
                  404,
                  "Section Not Found",
                  "The requested section is not available for booking."
                )
              );
          }
        }
        const ip = request.ip;
        const sessionId = randomUUID();
        // Holds that ran out release the card authorisation their guests made (ADR-040) before the
        // table is offered again. Scoped to this venue so one venue's Stripe calls never block or
        // couple another. Best effort: the hold taken now must not hang on another guest's Stripe
        // call, and an intent left behind lapses on its own and was never captured.
        try {
          await holdService.cleanupExpired(venueId);
        } catch (error) {
          request.log.warn({ err: error }, "could not release expired holds before a new hold");
        }
        const excludeReservationId = await bookingBeingChanged(request, venueId);
        const result = await holdService.create(
          {
            venueId,
            date,
            time: startTime,
            partySize,
            experienceId,
            acceptedDeparture,
            ...(tableId ? { tableId } : {}),
            ...(sectionId ? { sectionId } : {}),
          },
          sessionId,
          {
            member: (await verifiedMember(request, venueId)) !== null,
            ...(excludeReservationId ? { excludeReservationId } : {}),
          }
        );

        if (!result.success) {
          return sendBookingRefusal(reply, result.refusal, PUBLIC_HOLD_VIEW);
        }

        incrementHoldCount(ip);
        return reply.status(201).send({ data: result.hold });
      }
    )
  );

  fastify.delete<{
    Params: { slug: string; holdId: string };
  }>(
    "/:slug/holds/:holdId",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Release a reservation hold (public)",
        tags: ["Public"],
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: venueNotFound,
        // Session-id ownership check — see readSessionId's doc comment for why
        // the hold id itself is not proof of ownership. Answers 401 before the
        // slug lookup, as it always did.
        before: (request, reply) =>
          readSessionId(request, reply, "release") === null ? reply : undefined,
      },
      async (request, reply, { venueId }) => {
        const { holdId } = request.params;
        const ip = request.ip;
        const sessionId = sessionIdOf(request);

        // Check venue ownership side-effect-free BEFORE peekSlot/getById so a mismatched
        // slug can never trigger expired-hold Stripe void/deletion on another venue's hold.
        const ownerVenueId = await holdService.getVenueId(holdId);
        if (ownerVenueId !== venueId) {
          return reply.status(204).send();
        }

        const slot =
          typeof holdService.peekSlot === "function"
            ? await holdService.peekSlot(holdId, sessionId).catch(() => null)
            : null;
        // A guest who walks away releases what they authorised for this hold (ADR-040). Only the
        // owning session may, the same proof `release` itself checks.
        const hold = await holdService.getById(holdId);
        if (!hold || hold.venueId !== venueId) {
          // Either the hold is gone (or belongs to another venue), or it expired and `getById`
          // already attempted to release its deposit (deleting the row if that succeeded, or
          // keeping the row for retry if Stripe failed). Never fall through to `release`, which
          // would delete a kept expired hold and strand its authorised deposit under RLS.
          return reply.status(204).send();
        }
        if (hold.sessionId === sessionId) {
          const released = await holdDepositVoider.onHoldsExpiring([
            { id: holdId, venueId: hold.venueId },
          ]);
          // A deposit that could not be released stays reachable through its hold row, which
          // lapses by itself and is swept again: keep the row rather than strand the intent.
          if (!released.includes(holdId)) return reply.status(204).send();
        }

        const released = await holdService.release(holdId, sessionId);
        if (released) {
          decrementHoldCount(ip);
          if (slot) {
            // Unified opener order (#13626): SlotAlert (pre-hold) -> TimeWaitlist -> time upgrades.
            const runReleasedSlotOpeners = async () => {
              if (slot.tableId) {
                try {
                  const backfill =
                    await fastify.services.slotAlertService.backfillCancelledReservation({
                      venueId: slot.venueId,
                      date: slot.serviceDate,
                      startTime: slot.startTime.toISOString(),
                      tableId: slot.tableId,
                      partySize: 1,
                    });
                  if (backfill.matched) return;
                } catch (err: unknown) {
                  request.log.warn(
                    { err, holdId, venueId: slot.venueId },
                    "slot-alert trigger after public hold release failed"
                  );
                }
              }
              try {
                await fastify.services.timeWaitlistService.onInstantFreed(
                  slot.venueId,
                  slot.startTime,
                  slot.serviceDate
                );
              } catch (err: unknown) {
                request.log.warn(
                  { err, holdId, venueId: slot.venueId },
                  "time-waitlist trigger after public hold release failed"
                );
              }
              if (slot.endTime && slot.tableId) {
                try {
                  await notifyHoldsReleased([
                    {
                      id: holdId,
                      venueId: slot.venueId,
                      serviceDate: slot.serviceDate,
                      startTime: slot.startTime,
                      endTime: slot.endTime,
                      tableId: slot.tableId,
                      source: "hold_release",
                      occurredAt: new Date(),
                    },
                  ]);
                } catch (err: unknown) {
                  request.log.warn(
                    { err, holdId, venueId: slot.venueId },
                    "time-upgrade trigger after public hold release failed"
                  );
                }
              }
            };
            void runReleasedSlotOpeners();
          }
        }

        return reply.status(204).send();
      }
    )
  );

  // GET the hold's status. The staff counterpart (/api/v1/holds/:id) is
  // addressed by hold id alone; this one resolves the venue from the slug and
  // requires the creating session, so a guessed hold id reveals nothing (#4487).
  fastify.get<{
    Params: { slug: string; holdId: string };
    Reply: ApiResponse<ReservationHold> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/holds/:holdId",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Get a reservation hold's status (public)",
        tags: ["Public"],
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: venueNotFound,
        // The session header answers 401 before the slug lookup, as it always did.
        before: (request, reply) =>
          readSessionId(request, reply, "read") === null ? reply : undefined,
      },
      async (request, reply, { venueId }) => {
        const { holdId } = request.params;
        const sessionId = sessionIdOf(request);
        const ownerVenueId = await holdService.getVenueId(holdId);
        if (ownerVenueId !== venueId) {
          return reply
            .status(404)
            .send(createProblemDetails(404, "Not Found", "Hold not found or expired."));
        }
        const hold = await holdService.getById(holdId);
        // A hold from another venue, or one this session does not own, is
        // reported as absent — never as a distinct status that would confirm it
        // exists somewhere.
        if (!hold || hold.venueId !== venueId || hold.sessionId !== sessionId) {
          return reply
            .status(404)
            .send(createProblemDetails(404, "Not Found", "Hold not found or expired."));
        }

        const checkout = await readCheckoutGuest(request, { venueId, holdId });
        if (checkout.invalid) return sendInvalidGuestLink(reply);
        if (!checkout.guest) return reply.send({ data: hold });
        // Which required details the page still has to ask for. Never the details themselves.
        const guestContactMissing = await requiredContactGaps(venueId, {
          guestEmail: checkout.guest.email ?? undefined,
          guestPhone: checkout.guest.phone ?? undefined,
        });
        return reply.send({ data: { ...hold, guestContactMissing } });
      }
    )
  );

  // Confirm the hold into a reservation. Mirrors the staff route's response
  // shape (`{ data, manageToken? }`) so one api-client method covers both, but
  // adds slug scoping and drops `guestId` from the accepted body (#4487).
  fastify.post<{
    Params: { slug: string; holdId: string };
    Body: {
      guestName?: string;
      guestEmail?: string;
      guestPhone?: string;
      notes?: string;
      occasion?: Occasion;
      seatingPreference?: SeatingPreference;
      locale?: string;
      source?: PublicReservationSource;
    };
    Reply:
      | (ApiResponse<Reservation> & { manageToken?: string })
      | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/holds/:holdId/confirm",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Confirm a reservation hold (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug", "holdId"],
          properties: { slug: { type: "string" }, holdId: { type: "string" } },
        },
        body: publicHoldConfirmBodyJsonSchema,
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: venueNotFound,
        // The session header answers 401 before the slug lookup, as it always did.
        before: (request, reply) =>
          readSessionId(request, reply, "confirm") === null ? reply : undefined,
      },
      async (request, reply, { venueId }) => {
        const { holdId } = request.params;
        const ip = request.ip;
        const sessionId = sessionIdOf(request);
        // Fields are named explicitly rather than forwarding the parsed body:
        // Fastify leaves unknown properties on `request.body`, so spreading it
        // would let an anonymous caller smuggle a `guestId` and attach its
        // reservation to someone else's guest record.
        const {
          guestName: typedName,
          guestEmail: typedEmail,
          guestPhone: typedPhone,
          notes,
          occasion,
          seatingPreference,
          locale,
          source,
        } = request.body;
        // A checkout link's signed token names the guest (#13902). `checkoutDetails` decides
        // whether this booking carries their record's name and contact or only what was typed.
        const checkout = await readCheckoutGuest(request, { venueId, holdId });
        if (checkout.invalid) return sendInvalidGuestLink(reply);
        const record = checkout.guest;
        const details = checkoutDetails(record, {
          name: typedName,
          email: typedEmail,
          phone: typedPhone,
        });
        const { name: guestName, email: guestEmail, phone: guestPhone } = details;
        const contactRefusal = await missingRequiredContact(venueId, { guestEmail, guestPhone });
        if (contactRefusal) {
          return reply.status(400).send(
            createProblemDetails(400, "Bad Request", contactRefusal, undefined, undefined, {
              code: "CONTACT_REQUIRED",
            })
          );
        }
        // The schema only caps guestPhone's length (unlike guestEmail's z.email() format check),
        // so a malformed one must be refused here rather than reaching storage and SMS delivery.
        // Only when it's what this request typed, though: `details.fromRecord` means it's the
        // checkout-link guest's already-stored phone (#13902), never validated on write, and
        // refusing it here would 400 a booking the guest did nothing to cause this time.
        const phoneRefusal = details.fromRecord ? null : invalidGuestPhoneReason(guestPhone);
        if (phoneRefusal) {
          return reply.status(400).send(
            createProblemDetails(400, "Bad Request", phoneRefusal, undefined, undefined, {
              code: "INVALID_GUEST_PHONE",
            })
          );
        }
        // Only mint a manage token when an email was actually supplied: a
        // phone-only booking is stored with `guestEmail: null`, and a token
        // signed with "" could never validate against it. Minted once, for the
        // confirmed reservation, and shared by the confirmation email and the
        // response.
        let manageToken: string | undefined;
        // Whether this booking needs a deposit is decided here, from the contact just submitted,
        // BEFORE the hold becomes a reservation (ADR-040): a deposit that is owed but not yet
        // authorised keeps the hold and creates nothing. A failed read must not let a booking
        // that owes a deposit through, so it surfaces as an error the guest can retry.
        const depositRequired = await rebookRequiresDeposit(
          venueId,
          { guestEmail: guestEmail ?? null, guestPhone: guestPhone ?? null },
          record
        );
        const member = await verifiedMember(request, venueId);
        // Without a checkout link the booking joins the profile its typed contact matches, as staff
        // bookings do. Typed contact proves nothing, so the reply never tells (SC11).
        const link = record ? null : await resolveGuestLink({ venueId, guestEmail, guestPhone });
        const guestId = record?.id ?? (link?.ok ? link.guestId : null);
        const result = await fastify.transitions.confirmHold(
          {
            holdId,
            sessionId,
            venueId,
            replayEarlierConfirm: true,
            guestDetails: {
              ...(guestId ? { guestId } : {}),
              guestName,
              guestEmail,
              guestPhone,
              notes,
              occasion,
              seatingPreference,
            },
            depositRequired,
            voidDeposit: holdDepositVoider.voidDeposit,
            // Only a checkout token proves who is booking, so the actor carries no id without one.
            actor: guestActor(record?.id ?? null),
            // A member-window hold books only for the verified member it was made for (#9625).
            memberEmail: member?.email,
            // Captured from the request so later guest emails brand by it (#7892).
            originHost: resolveOriginHost(request.headers.origin),
            // The widget's language, so later notices speak it; unsupported reads as en-US.
            locale: resolveGuestNoticeLocale(locale),
            // Channel attribution (#12879): verified member token always wins over ?src=; else public ?src= or direct.
            source: member ? "regulars_club" : (source ?? "direct"),
          },
          {
            door: "public-hold",
            manageToken: (reservation) =>
              guestEmail
                ? (manageToken = generateManageToken(reservation.id, guestEmail))
                : undefined,
          }
        );

        if (!result.success) {
          return sendBookingRefusal(reply, result.refusal, PUBLIC_CONFIRM_VIEW);
        }

        // The hold is consumed, so it no longer counts against the per-IP
        // active-hold cap — same bookkeeping the release path does. A replay
        // consumed nothing, or retries would free slots the caller still holds.
        if (!result.replayed) decrementHoldCount(ip);
        const withheld =
          details.fromRecord ||
          (result.replayed === true && !typedTheBookingsContact(result.reservation, details));

        const booking = withoutGuestLink(result.reservation);

        return (
          reply
            .status(201)
            // The deposit, if one was owed, is already authorised: nothing is left to pay.
            .send({
              ...publicConfirmation(
                result.replayed ? replayedBooking(booking, withheld) : booking,
                manageToken,
                withheld
              ),
              depositRequired: false,
            })
        );
      }
    )
  );
};
