import type { FastifyPluginAsync } from "fastify";
import {
  takesDepositsIn,
  createProblemDetails,
  PublicTableMapQuerySchema,
  publicTableMapQueryJsonSchema,
  tableMaxCovers,
} from "@mbe/types";
import { validateDateString, validatePartySize } from "@mbe/database";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";
import { verifiedMember } from "./public-member.js";
import { availableTablesAt } from "../services/availability.js";

/**
 * Largest party the guest map answers for; anything bigger is a bad request.
 * Matches the venue-configurable online-booking ceiling (largestParty.max,
 * apps/hospitality/src/components/availability/booking-rules.ts) — the same
 * 100 the booking routes themselves allow (#4979, #10510, #12657).
 */
const MAX_PARTY_SIZE = 100;

/**
 * The only fields a guest may see about a table. Fastify serialises the reply
 * through this schema, so a field added to the table row can never leak by
 * accident: nothing here is a reservation, guest, hold, duration or staff note.
 */
const tableMapResponseJsonSchema = {
  type: "object",
  properties: {
    data: {
      type: "object",
      properties: {
        enabled: { type: "boolean" },
        tables: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              shapeMetadata: {
                type: ["object", "null"],
                properties: {
                  x: { type: "number" },
                  y: { type: "number" },
                  width: { type: "number" },
                  height: { type: "number" },
                  rotation: { type: "number" },
                  shape: { type: "string" },
                  color: { type: "string" },
                },
              },
              capacity: { type: "integer" },
              maxCovers: { type: "integer" },
              features: { type: "array", items: { type: "string" } },
              upgradeFeeCents: { type: ["integer", "null"] },
              minimumSpendCents: { type: ["integer", "null"] },
              available: { type: "boolean" },
            },
            required: [
              "id",
              "name",
              "shapeMetadata",
              "capacity",
              "maxCovers",
              "features",
              "upgradeFeeCents",
              "minimumSpendCents",
              "available",
            ],
          },
        },
      },
      required: ["enabled", "tables"],
    },
  },
  required: ["data"],
} as const;

export const publicTableMapRoutes: FastifyPluginAsync = async (fastify) => {
  const { availabilityService, venueService, floorPlanService } = fastify.services;

  fastify.get<{
    Params: { slug: string };
    Querystring: { date: string; time: string; partySize: string };
  }>(
    "/:slug/table-map",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Tables on the active floor plan and which are free for a slot (public)",
        description:
          "`time` is the slot's start as listed by the availability route. Returns only what a guest may see: id, name, shape, seats, features, availability.",
        tags: ["Public"],
        params: {
          type: "object",
          properties: { slug: { type: "string" } },
          required: ["slug"],
        },
        querystring: publicTableMapQueryJsonSchema,
        response: { 200: tableMapResponseJsonSchema },
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: (slug) => ({
          title: "Venue Not Found",
          detail: `No venue found with slug '${slug}'.`,
        }),
      },
      async (request, reply) => {
        const { slug } = request.params;
        const query = PublicTableMapQuerySchema.safeParse(request.query);
        if (!query.success) {
          return reply
            .status(400)
            .send(
              createProblemDetails(400, "Invalid Query", "date, time or partySize is invalid.")
            );
        }
        const { date, time, partySize } = query.data;

        const venue = await venueService.getBySlug(slug);
        if (!venue) {
          return reply
            .status(404)
            .send(
              createProblemDetails(404, "Venue Not Found", `No venue found with slug '${slug}'.`)
            );
        }

        const partySizeResult = validatePartySize(partySize);
        if (!partySizeResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Party Size", partySizeResult.error));
        }
        if (partySizeResult.value > MAX_PARTY_SIZE) {
          return reply
            .status(400)
            .send(
              createProblemDetails(
                400,
                "Invalid Party Size",
                `Party size cannot exceed ${MAX_PARTY_SIZE}.`
              )
            );
        }
        const dateResult = validateDateString(date);
        if (!dateResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Time", dateResult.error));
        }
        if (Number.isNaN(Date.parse(time))) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Time", "time is not a valid value."));
        }

        if (!venue.guestTableChoice) return reply.send({ data: { enabled: false, tables: [] } });

        const plan = await floorPlanService.getActiveByVenueId(venue.id);
        if (!plan) return reply.send({ data: { enabled: true, tables: [] } });

        const member = await verifiedMember(request, venue.id);
        const { slots } = await availabilityService.getDayAvailability(
          venue.id,
          date,
          partySizeResult.value,
          undefined,
          { logger: request.log, member: member !== null }
        );
        const free = new Set(availableTablesAt(slots, time).map((t) => t.id));

        const tables = (plan.tables ?? [])
          .filter((t) => t.isActive)
          .map((t) => ({
            id: t.id,
            name: t.name,
            shapeMetadata: t.shapeMetadata,
            capacity: t.capacity,
            maxCovers: tableMaxCovers(t),
            features: t.features ?? [],
            upgradeFeeCents: takesDepositsIn(venue.currencyCode)
              ? (t.upgradeFeeCents ?? null)
              : null,
            minimumSpendCents: t.minimumSpendCents ?? null,
            available: free.has(t.id),
          }));

        return reply.send({ data: { enabled: true, tables } });
      }
    )
  );
};
