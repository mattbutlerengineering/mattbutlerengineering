import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type {
  ApiResponse,
  Occasion,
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
import { generateManageToken } from "./public-reservations.js";
import { withoutGuestLink } from "../services/serializers.js";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";
import { verifiedMember } from "./public-member.js";
import {
  getActiveHoldCount,
  incrementHoldCount,
  decrementHoldCount,
  MAX_ACTIVE_HOLDS,
} from "../middleware/public-rate-limit.js";
import { guestActor } from "../services/reservation-events.js";
import { gateProblem } from "../services/assert-bookable.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { resolveOriginHost } from "../config/host-brand.js";

const SESSION_ID_HEADER = "x-session-id";

/** hold-confirm failure code -> HTTP status, shared with the staff route. */
const CONFIRM_ERROR_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  EXPIRED: 410,
  SESSION_MISMATCH: 403,
  CONFLICT: 409,
  PACING_EXCEEDED: 422,
  MEMBER_REQUIRED: 403,
  MEMBER_CAP_REACHED: 422,
  MEMBER_SUSPENDED: 403,
};

const CONFIRM_ERROR_TITLE: Record<string, string> = {
  NOT_FOUND: "Not Found",
  EXPIRED: "Hold Expired",
  SESSION_MISMATCH: "Forbidden",
  CONFLICT: "Conflict",
  PACING_EXCEEDED: "Pacing Limit Reached",
  MEMBER_REQUIRED: "Member Link Required",
  MEMBER_CAP_REACHED: "Early Booking Limit Reached",
  MEMBER_SUSPENDED: "Early Booking Paused",
};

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

export const publicHoldRoutes: FastifyPluginAsync = async (fastify) => {
  const { holdService } = fastify.services;

  fastify.post<{
    Params: { slug: string };
    Body: { date: string; startTime: string; endTime: string; partySize: number };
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
        const { date, startTime, partySize } = request.body;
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
        const ip = request.ip;
        const sessionId = randomUUID();
        const result = await holdService.create(
          { venueId, date, time: startTime, partySize },
          sessionId,
          { member: (await verifiedMember(request, venueId)) !== null }
        );

        if (result.rejection) {
          return reply.status(422).send(gateProblem(result.rejection));
        }

        if (!result.success) {
          return reply
            .status(409)
            .send(
              createProblemDetails(
                409,
                "Slot Unavailable",
                result.error ?? "The requested time slot is no longer available."
              )
            );
        }

        incrementHoldCount(ip);
        return reply.status(201).send({ data: result.hold! });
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
      async (request, reply) => {
        const { holdId } = request.params;
        const ip = request.ip;
        const sessionId = sessionIdOf(request);

        const released = await holdService.release(holdId, sessionId);
        if (released) {
          decrementHoldCount(ip);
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
        const hold = await holdService.getById(holdId);
        // A hold from another venue, or one this session does not own, is
        // reported as absent — never as a distinct status that would confirm it
        // exists somewhere.
        if (!hold || hold.venueId !== venueId || hold.sessionId !== sessionId) {
          return reply
            .status(404)
            .send(createProblemDetails(404, "Not Found", "Hold not found or expired."));
        }

        return reply.send({ data: hold });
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
        const { guestName, guestEmail, guestPhone, notes, occasion, seatingPreference, locale } =
          request.body;
        // Only mint a manage token when an email was actually supplied: a
        // phone-only booking is stored with `guestEmail: null`, and a token
        // signed with "" could never validate against it. Minted once, for the
        // confirmed reservation, and shared by the confirmation email and the
        // response.
        let manageToken: string | undefined;
        const result = await fastify.transitions.confirmHold(
          {
            holdId,
            sessionId,
            venueId,
            guestDetails: { guestName, guestEmail, guestPhone, notes, occasion, seatingPreference },
            // No guest record exists yet, so the guest actor carries no id.
            actor: guestActor(null),
            // A member-window hold books only for the verified member it was made for (#9625).
            memberEmail: (await verifiedMember(request, venueId))?.email,
            // Captured from the request so later guest emails brand by it (#7892).
            originHost: resolveOriginHost(request.headers.origin),
            // The widget's language, so later notices speak it; unsupported reads as en-US.
            locale: resolveGuestNoticeLocale(locale),
          },
          {
            door: "public-hold",
            manageToken: (reservation) =>
              guestEmail
                ? (manageToken = generateManageToken(reservation.id, guestEmail))
                : undefined,
          }
        );

        if (!result.success && result.rejection) {
          return reply.status(422).send(gateProblem(result.rejection));
        }

        if (!result.success) {
          const httpStatus = CONFIRM_ERROR_STATUS[result.errorCode] ?? 409;
          const title = CONFIRM_ERROR_TITLE[result.errorCode] ?? "Conflict";
          return reply
            .status(httpStatus)
            .send(createProblemDetails(httpStatus, title, result.error));
        }

        // The hold is consumed, so it no longer counts against the per-IP
        // active-hold cap — same bookkeeping the release path does.
        decrementHoldCount(ip);

        // Whether this booking needs a deposit is decided here, from the
        // contact just submitted. It is the only place a caller learns it, and
        // only for the booking they are making (no standalone lookup).
        // The booking is already committed, so a failed read must not become a 500 the guest
        // cannot retry (the hold is consumed). Fall back to no deposit, as the widget did before.
        let depositRequired = false;
        try {
          depositRequired = await rebookRequiresDeposit(venueId, {
            guestEmail: guestEmail ?? null,
            guestPhone: guestPhone ?? null,
          });
        } catch (error) {
          request.log.error({ err: error, venueId }, "deposit check failed after hold confirm");
        }

        return reply
          .status(201)
          .send({ data: withoutGuestLink(result.reservation), manageToken, depositRequired });
      }
    )
  );
};
