import type { FastifyPluginAsync } from "fastify";
import type {
  ApiResponse,
  ReservationHold,
  TimeWaitlistEligibility,
  TimeWaitlistJoinRequest,
  TimeWaitlistJoinResult,
  TimeWaitlistStatusView,
} from "@mbe/types";
import {
  createProblemDetails,
  timeWaitlistClaimBodyJsonSchema,
  TimeWaitlistClaimRequestSchema,
  TimeWaitlistEligibilityQuerySchema,
  timeWaitlistJoinBodyJsonSchema,
  TimeWaitlistJoinRequestSchema,
  timeWaitlistLeaveBodyJsonSchema,
  TimeWaitlistLeaveRequestSchema,
  TimeWaitlistStatusQuerySchema,
} from "@mbe/types";
import { validateDateString, validatePartySize } from "@mbe/database";
import { validatePhone } from "../services/waitlist-notifier.js";
import {
  generateTimeWaitlistStatusToken,
  verifyTimeWaitlistStatusToken,
} from "../services/waitlist-status-token.js";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";

const STATUS_NOT_FOUND_DETAIL = "No such time-based waitlist entry for this venue.";

/**
 * Public (unauthenticated) time-based waitlist routes (ADR-042, #10480).
 * Every route resolves its venue from `:slug` via `publicVenueScoped` (ADR-026)
 * and never exposes guest PII on unauthenticated reads or join responses.
 */
export const publicTimeWaitlistRoutes: FastifyPluginAsync = async (fastify) => {
  const { timeWaitlistService } = fastify.services;

  // GET /:slug/time-waitlist/eligibility
  fastify.get<{
    Params: { slug: string };
    Querystring: { date: string; time: string; partySize: string };
    Reply: ApiResponse<TimeWaitlistEligibility> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/time-waitlist/eligibility",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Check whether a requested time is eligible for the time-based waitlist (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        querystring: {
          type: "object",
          required: ["date", "time", "partySize"],
          properties: {
            date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
            time: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
            partySize: { type: "string" },
          },
        },
      },
    },
    publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (request, reply, { venueId }) => {
        const parsedQuery = TimeWaitlistEligibilityQuerySchema.safeParse(request.query);
        if (!parsedQuery.success) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "Invalid query parameters"));
        }
        const { date, time, partySize } = parsedQuery.data;

        const dateResult = validateDateString(date);
        if (!dateResult.valid) {
          return reply.code(400).send(createProblemDetails(400, "Bad Request", dateResult.error));
        }
        const partySizeResult = validatePartySize(partySize);
        if (!partySizeResult.valid) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Invalid Party Size", partySizeResult.error));
        }

        const result = await timeWaitlistService.checkEligibility(venueId, {
          serviceDate: date,
          requestedTime: time,
          partySize: partySizeResult.value,
        });

        return reply.send({
          data: result.eligible
            ? { eligible: true, reason: result.code }
            : { eligible: false, reason: result.reason },
        });
      }
    )
  );

  // POST /:slug/time-waitlist — join time-based waitlist
  fastify.post<{
    Params: { slug: string };
    Body: TimeWaitlistJoinRequest;
    Reply: ApiResponse<TimeWaitlistJoinResult> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/time-waitlist",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Join the time-based waitlist for a full seating (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: timeWaitlistJoinBodyJsonSchema,
      },
    },
    publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (request, reply, { venueId }) => {
        const parsedBody = TimeWaitlistJoinRequestSchema.safeParse(request.body);
        if (!parsedBody.success) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "Invalid time-waitlist join payload"));
        }
        const { serviceDate, requestedTime, partySize, guestName, guestPhone, locale } =
          parsedBody.data;

        const dateResult = validateDateString(serviceDate);
        if (!dateResult.valid) {
          return reply.code(400).send(createProblemDetails(400, "Bad Request", dateResult.error));
        }

        if (!validatePhone(guestPhone)) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "Invalid phone number"));
        }

        const result = await timeWaitlistService.join(venueId, {
          serviceDate,
          requestedTime,
          partySize,
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim(),
          ...(locale ? { locale } : {}),
        });

        if (!result.ok) {
          return reply.code(409).send({
            ...createProblemDetails(
              409,
              "Waitlist Not Available",
              `This time is not eligible for the waitlist (${result.reason}).`
            ),
            code: result.reason,
          });
        }

        return reply.code(201).send({
          data: {
            statusToken: generateTimeWaitlistStatusToken(result.entry.id, venueId),
            serviceDate: result.entry.serviceDate,
            requestedTime: result.entry.requestedTime,
            partySize: result.entry.partySize,
            status: result.entry.status,
          },
        });
      }
    )
  );

  // GET /:slug/time-waitlist/status?token=...
  fastify.get<{
    Params: { slug: string };
    Querystring: { token: string };
    Reply: ApiResponse<TimeWaitlistStatusView> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/time-waitlist/status",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Read a time-based waitlist entry's status (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        querystring: {
          type: "object",
          required: ["token"],
          properties: { token: { type: "string", minLength: 1, maxLength: 512 } },
        },
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: () => ({ title: "Not Found", detail: STATUS_NOT_FOUND_DETAIL }),
      },
      async (request, reply, { venueId }) => {
        const notFound = () =>
          reply.code(404).send(createProblemDetails(404, "Not Found", STATUS_NOT_FOUND_DETAIL));

        const parsedQuery = TimeWaitlistStatusQuerySchema.safeParse(request.query);
        if (!parsedQuery.success) return notFound();

        const verified = verifyTimeWaitlistStatusToken(parsedQuery.data.token, venueId);
        if (!verified.valid) return notFound();

        const entry = await timeWaitlistService.getById(venueId, verified.entryId);
        if (!entry || entry.venueId !== venueId) return notFound();

        return reply.send({
          data: {
            serviceDate: entry.serviceDate,
            requestedTime: entry.requestedTime,
            partySize: entry.partySize,
            status: entry.status,
            offerExpiresAt: entry.offerExpiresAt?.toISOString() ?? null,
            claimToken: entry.status === "OFFERED" ? entry.claimToken : null,
          },
        });
      }
    )
  );

  // POST /:slug/time-waitlist/leave
  fastify.post<{
    Params: { slug: string };
    Body: { token: string };
    Reply: ApiResponse<{ status: string }> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/time-waitlist/leave",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Leave a time-based waitlist entry (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: timeWaitlistLeaveBodyJsonSchema,
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: () => ({ title: "Not Found", detail: STATUS_NOT_FOUND_DETAIL }),
      },
      async (request, reply, { venueId }) => {
        const notFound = () =>
          reply.code(404).send(createProblemDetails(404, "Not Found", STATUS_NOT_FOUND_DETAIL));

        const parsedBody = TimeWaitlistLeaveRequestSchema.safeParse(request.body);
        if (!parsedBody.success) return notFound();

        const verified = verifyTimeWaitlistStatusToken(parsedBody.data.token, venueId);
        if (!verified.valid) return notFound();

        const left = await timeWaitlistService.leave(venueId, verified.entryId);
        if (!left) return notFound();

        return reply.send({ data: { status: left.status } });
      }
    )
  );

  // POST /:slug/time-waitlist/claim — open claim link, re-run pipeline, create hold
  fastify.post<{
    Params: { slug: string };
    Body: { claimToken: string };
    Reply:
      | ApiResponse<{ hold: ReservationHold; sessionId: string }>
      | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/time-waitlist/claim",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Claim an offered time-based waitlist spot and create a hold (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: timeWaitlistClaimBodyJsonSchema,
      },
    },
    publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (request, reply, { venueId }) => {
        const parsedBody = TimeWaitlistClaimRequestSchema.safeParse(request.body);
        if (!parsedBody.success) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "Invalid claim token payload"));
        }
        const result = await timeWaitlistService.claimOffer(venueId, parsedBody.data.claimToken);

        if (!result.ok) {
          if (result.reason === "not_found") {
            return reply
              .code(404)
              .send(createProblemDetails(404, "Not Found", "Waitlist offer not found."));
          }
          if (result.reason === "offer_expired") {
            return reply
              .code(410)
              .send(createProblemDetails(410, "Offer Expired", "This waitlist offer has expired."));
          }
          if (result.reason === "already_claimed") {
            return reply.code(409).send({
              ...createProblemDetails(409, "Already Claimed", "This table is already claimed."),
              code: result.reason,
            });
          }
          return reply.code(409).send({
            ...createProblemDetails(
              409,
              "Offer Unavailable",
              result.keptPlace
                ? "This table is no longer available. You’re still on the waitlist, and we’ll text you if one opens for this time."
                : "This table is no longer available to claim."
            ),
            ...(result.code ? { code: result.code } : {}),
            ...(result.keptPlace ? { keptPlace: true } : {}),
          });
        }

        return reply.code(201).send({
          data: { hold: result.hold, sessionId: result.sessionId },
        });
      }
    )
  );
};
