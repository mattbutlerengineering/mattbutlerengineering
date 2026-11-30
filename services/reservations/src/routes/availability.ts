import type { FastifyPluginAsync } from "fastify";
import type { TimeSlot, DateAvailability, ApiResponse, ProblemDetails } from "@mbe/types";
import {
  createProblemDetails,
  availabilityQueryJsonSchema,
  availabilityDatesQueryJsonSchema,
} from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { validateDateString, validatePartySize, validateDateRange } from "@mbe/database";
import { venueScoped } from "./venue-scope.js";

type SlotsRoute = {
  Params: { venueId: string };
  Querystring: { date: string; partySize: string; duration?: string };
  Reply: ApiResponse<TimeSlot[]> | ProblemDetails;
};

type DatesRoute = {
  Params: { venueId: string };
  Querystring: { startDate: string; endDate: string; partySize: string };
  Reply: ApiResponse<DateAvailability[]> | ProblemDetails;
};

// Schema for TimeSlot
const TimeSlotSchema = {
  $id: "TimeSlot",
  type: "object",
  description: "An available time slot for a reservation",
  required: ["time", "available"],
  properties: {
    time: {
      type: "string",
      format: "date-time",
      description: "The start time of the slot in ISO 8601 format",
    },
    available: {
      type: "boolean",
      description: "Whether this slot has any available tables",
    },
    tables: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          capacity: { type: "integer" },
          minCovers: { type: "integer" },
          maxCovers: { type: "integer", nullable: true },
        },
      },
      description: "Available tables for this slot (only included if available)",
    },
  },
} as const;

// Schema for DateAvailability
const DateAvailabilitySchema = {
  $id: "DateAvailability",
  type: "object",
  description: "Availability summary for a specific date",
  required: ["date", "hasAvailability"],
  properties: {
    date: {
      type: "string",
      format: "date",
      description: "The date in YYYY-MM-DD format",
    },
    hasAvailability: {
      type: "boolean",
      description: "Whether any time slots are available on this date",
    },
    slotCount: {
      type: "integer",
      description: "Number of available time slots",
    },
    closure: {
      type: "object",
      description: "Present when the date is closed (DateAvailabilitySchema in @mbe/types)",
      properties: { message: { type: "string" } },
    },
  },
} as const;

export const availabilityRoutes: FastifyPluginAsync = async (fastify) => {
  // Resolve domain services from the buildApp seam (issue #3357) rather than
  // importing the sibling singletons directly — tests inject fakes via
  // buildApp({ services }).
  const { availabilityService, venueService } = fastify.services;

  // Register schemas
  fastify.addSchema(TimeSlotSchema);
  fastify.addSchema(DateAvailabilitySchema);

  // GET /:venueId - Get available time slots for a date
  fastify.get<SlotsRoute>(
    "/:venueId",
    {
      preHandler: requireAuth,
      schema: {
        summary: "Get available time slots",
        operationId: "getAvailability",
        description:
          "Get all available time slots for a venue on a specific date for a given party size.",
        tags: ["Availability"],
        params: {
          type: "object",
          required: ["venueId"],
          properties: {
            venueId: {
              type: "string",
              description: "The venue ID",
            },
          },
        },
        querystring: availabilityQueryJsonSchema,
        response: {
          200: {
            type: "object",
            properties: {
              data: {
                type: "array",
                items: { $ref: "TimeSlot#" },
              },
            },
          },
          404: { $ref: "Error#" },
        },
      },
    },
    venueScoped<SlotsRoute>({ venue: "params" }, async (request, reply, { venueId }) => {
      const { date, partySize, duration } = request.query;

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

      const slots = await availabilityService.generateTimeSlots(
        venueId,
        date,
        partySizeResult.value,
        durationNum
      );

      return { data: slots };
    })
  );

  // GET /:venueId/dates - Get dates with availability in a range
  fastify.get<DatesRoute>(
    "/:venueId/dates",
    {
      preHandler: requireAuth,
      schema: {
        summary: "Get dates with availability",
        operationId: "getAvailableDates",
        description:
          "Get a list of dates with availability in a date range. Useful for calendar displays.",
        tags: ["Availability"],
        params: {
          type: "object",
          required: ["venueId"],
          properties: {
            venueId: {
              type: "string",
              description: "The venue ID",
            },
          },
        },
        querystring: availabilityDatesQueryJsonSchema,
        response: {
          200: {
            type: "object",
            properties: {
              data: {
                type: "array",
                items: { $ref: "DateAvailability#" },
              },
            },
          },
          404: { $ref: "Error#" },
        },
      },
    },
    venueScoped<DatesRoute>({ venue: "params" }, async (request, reply, { venueId }) => {
      const { startDate, endDate, partySize } = request.query;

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
        partySizeResult.value
      );

      return { data: dates };
    })
  );
};
