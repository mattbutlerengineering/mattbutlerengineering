import type { FastifyPluginAsync } from "fastify";
import { localDateTimeOf } from "@mbe/availability";
import type { ApiResponse } from "@mbe/types";
import type { EventRequestResult } from "@mbe/types/schemas";
import { createProblemDetails, eventRequestResultJsonSchema } from "@mbe/types";
import { EventRequestBodySchema } from "@mbe/types/schemas";
import { notifyOwnerOfEventRequest } from "../notifications.js";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";

/** The widget's default cap (`DatePartySelector`) when a venue configures none. */
const DEFAULT_MAX_PARTY_SIZE = 8;

type FieldErrors = Record<string, string>;

/**
 * Public (unauthenticated) endpoint for a party larger than the venue maximum to
 * request an event instead of calling (The Big Table, #11562). The venue comes
 * from the slug, never the body. The body is validated here rather than by the
 * route schema so every failure is a 422 carrying per-field `errors` the widget
 * shows inline. Rate limiting is `publicRateLimitHook`, like the other public
 * routes (no route-level `config.rateLimit`).
 */
export const publicEventRequestRoutes: FastifyPluginAsync = async (fastify) => {
  const { venueService, eventRequestService } = fastify.services;

  fastify.addSchema(eventRequestResultJsonSchema);

  const invalid = (errors: FieldErrors, detail: string) =>
    createProblemDetails(422, "Unprocessable Entity", detail, "about:blank", undefined, { errors });

  fastify.post<{
    Params: { slug: string };
    Reply: ApiResponse<EventRequestResult> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/event-requests",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Request an event for a party above the venue maximum (public)",
        description:
          "Stores a NEW event request for the venue named by the slug. A repeat of the same submission within a minute returns the existing request.",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        response: {
          201: { type: "object", properties: { data: { $ref: "EventRequestResult#" } } },
          404: { $ref: "Error#" },
        },
      },
    },
    publicVenueScoped({ slug: (request) => request.params.slug }, async (request, reply, scope) => {
      const parsed = EventRequestBodySchema.safeParse(request.body);
      if (!parsed.success) {
        const errors: FieldErrors = {};
        for (const issue of parsed.error.issues) {
          const field = String(issue.path[0] ?? "body");
          errors[field] ??= issue.message;
        }
        return reply.code(422).send(invalid(errors, "The event request is invalid."));
      }

      const venue = await venueService.getById(scope.venueId);
      const settings = venue?.settings;
      const maxPartySize = settings?.maxPartySize ?? DEFAULT_MAX_PARTY_SIZE;
      if (parsed.data.partySize <= maxPartySize) {
        return reply
          .code(422)
          .send(
            invalid(
              { partySize: `Party size must be above ${maxPartySize}.` },
              `Parties of ${maxPartySize} or fewer book a table directly.`
            )
          );
      }

      if (
        venue &&
        parsed.data.requestedDate < localDateTimeOf(new Date(), venue.ianaTimezone).date
      ) {
        return reply
          .code(422)
          .send(
            invalid(
              { requestedDate: "That date has passed." },
              "An event cannot be requested for a past date."
            )
          );
      }

      // venueId is the slug-resolved venue, never anything in the body.
      const { request: stored, created } = await eventRequestService.create({
        ...parsed.data,
        venueId: scope.venueId,
      });
      if (created) {
        // A failed email must never fail the request the guest already made.
        try {
          await notifyOwnerOfEventRequest(fastify.notificationPort, {
            to: settings?.ownerNotificationEmail,
            venueName: venue?.name ?? "your venue",
            request: parsed.data,
          });
        } catch (error) {
          request.log.error(
            { err: error, eventRequestId: stored.id },
            "event request notice failed"
          );
        }
      }
      return reply.code(201).send({ data: stored });
    })
  );
};
