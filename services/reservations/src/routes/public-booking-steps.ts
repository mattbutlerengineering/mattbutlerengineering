import type { FastifyPluginAsync } from "fastify";
import { BookingStepBodySchema, bookingStepEndpoints } from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { publicVenueScoped } from "./public-venue-scope.js";

/**
 * Counts a reached step of the public booking page (ADR-103). It has a rate limit of its own:
 * `publicRateLimitHook` is one budget for the whole booking, and a count must not use it up.
 */
export const publicBookingStepRoutes: FastifyPluginAsync = async (fastify) => {
  const { bookingStepsService } = fastify.services;

  registerEndpoint(fastify, bookingStepEndpoints.count, {
    docs: {
      summary: "Count a reached booking step (public)",
      description:
        "Adds one to a step for the venue's service day. Stores nothing about the guest.",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    handler: publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (request, reply, { venueId }) => {
        const { step } = BookingStepBodySchema.parse(request.body);
        await bookingStepsService.countStep(venueId, step);
        return reply.code(204).send();
      }
    ),
  });
};
