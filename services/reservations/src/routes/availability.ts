import { goldenHourReport } from "../services/golden-hour-report.js";
import type { FastifyPluginAsync } from "fastify";
import { goldenHourQuerySchema, availabilityEndpoints, createProblemDetails } from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { requireAuth } from "@mbe/auth/fastify";
import { validateDateString, validatePartySize, validateDateRange } from "@mbe/database";
import { venueScoped } from "./venue-scope.js";

export const availabilityRoutes: FastifyPluginAsync = async (fastify) => {
  // Resolve domain services from the buildApp seam (issue #3357) rather than
  // importing the sibling singletons directly — tests inject fakes via
  // buildApp({ services }).
  const { availabilityService, venueService } = fastify.services;

  fastify.get<{
    Params: { venueId: string };
    Querystring: { date: string; partySize: string; live?: string };
  }>(
    "/:venueId/golden-hour",
    {
      preValidation: requireAuth,
      schema: {
        params: {
          type: "object",
          required: ["venueId"],
          properties: { venueId: { type: "string", minLength: 1 } },
        },
        querystring: {
          type: "object",
          required: ["date", "partySize"],
          properties: {
            date: { type: "string" },
            partySize: { type: "string" },
            live: { type: "string", enum: ["true", "false"] },
          },
        },
      },
    },
    venueScoped({ venue: "params" }, async (request, reply, { venueId }) => {
      const query = goldenHourQuerySchema.safeParse(request.query);
      if (!query.success)
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid opportunity query"));
      const { date, partySize, live } = query.data;
      const size = validatePartySize(partySize);
      if (!validateDateString(date).valid || !size.valid)
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid date or party size"));
      const openings =
        live === "true"
          ? []
          : ((await availabilityService.getDayAvailability(venueId, date, size.value)).openings ??
            []);
      return { data: await goldenHourReport(venueId, date, openings, live === "true") };
    })
  );
  // GET /:venueId - Get available time slots for a date
  registerEndpoint(fastify, availabilityEndpoints.slots, {
    docs: {
      summary: "Get available time slots",
      operationId: "getAvailability",
      description:
        "Get all available time slots for a venue on a specific date for a given party size.",
      tags: ["Availability"],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "params" }, async (request, reply, { venueId }) => {
      const { date, partySize, duration, excludeReservationId } = request.query;

      // Validate venue exists
      const venue = await venueService.getById(venueId);
      if (!venue) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
      }

      const dateResult = validateDateString(date);
      if (!dateResult.valid) {
        return reply.code(400).send(createProblemDetails(400, "Bad Request", dateResult.error));
      }

      const partySizeResult = validatePartySize(partySize);
      if (!partySizeResult.valid) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", partySizeResult.error));
      }

      // Anchored so parseInt can't truncate trailing garbage (e.g. "20abc", "15e2") into a false positive.
      const durationNum = duration ? parseInt(duration, 10) : undefined;
      if (duration && (!/^\d+$/.test(duration) || isNaN(durationNum!) || durationNum! < 15)) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              "Invalid duration. Must be at least 15 minutes."
            )
          );
      }

      const { slots, closure, bookingPaused } = await availabilityService.getDayAvailability(
        venueId,
        date,
        partySizeResult.value,
        durationNum,
        {
          partySizeBounds: true,
          ...(excludeReservationId ? { excludeReservationId, staffMove: true } : {}),
        }
      );

      return {
        data: slots,
        ...(closure ? { closure } : {}),
        ...(bookingPaused ? { bookingPaused } : {}),
      };
    }),
  });

  // GET /:venueId/dates - Get dates with availability in a range
  registerEndpoint(fastify, availabilityEndpoints.dates, {
    docs: {
      summary: "Get dates with availability",
      operationId: "getAvailableDates",
      description:
        "Get a list of dates with availability in a date range. Useful for calendar displays.",
      tags: ["Availability"],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "params" }, async (request, reply, { venueId }) => {
      const { startDate, endDate, partySize, excludeReservationId } = request.query;

      // Validate venue exists
      const venue = await venueService.getById(venueId);
      if (!venue) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
      }

      const rangeResult = validateDateRange(startDate, endDate);
      if (!rangeResult.valid) {
        return reply.code(400).send(createProblemDetails(400, "Bad Request", rangeResult.error!));
      }

      const partySizeResult = validatePartySize(partySize);
      if (!partySizeResult.valid) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", partySizeResult.error));
      }

      const dates = await availabilityService.getAvailableDates(
        venueId,
        startDate,
        endDate,
        partySizeResult.value,
        ...(excludeReservationId ? [{ excludeReservationId, staffMove: true }] : [])
      );

      return { data: dates };
    }),
  });
};
