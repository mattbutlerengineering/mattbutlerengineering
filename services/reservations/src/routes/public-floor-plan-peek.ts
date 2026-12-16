import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, toPublicVenueProfile } from "@mbe/types";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";

/**
 * Layout only: shape and geometry. No id, name, capacity, feature, location or
 * availability — a guest-name table label or staff note can never ride along,
 * because Fastify serialises the reply through this schema (#12538).
 */
const peekResponseJsonSchema = {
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
              shape: { type: "string" },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number" },
              height: { type: "number" },
              rotation: { type: "number" },
            },
            required: ["shape", "x", "y", "width", "height"],
          },
        },
      },
      required: ["enabled", "tables"],
    },
  },
  required: ["data"],
} as const;

export const publicFloorPlanPeekRoutes: FastifyPluginAsync = async (fastify) => {
  const { venueService, floorPlanService } = fastify.services;

  fastify.get<{ Params: { slug: string } }>(
    "/:slug/floor-plan-peek",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Read-only floor-plan layout for the public venue page (public, opt-in)",
        description:
          "Empty unless the venue set `profile.showFloorPlan`. Returns geometry only, never table names or availability.",
        tags: ["Public"],
        params: {
          type: "object",
          properties: { slug: { type: "string" } },
          required: ["slug"],
        },
        response: { 200: peekResponseJsonSchema },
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
        const venue = await venueService.getBySlug(slug);
        if (!venue) {
          return reply
            .status(404)
            .send(
              createProblemDetails(404, "Venue Not Found", `No venue found with slug '${slug}'.`)
            );
        }

        const settings = venue.settings as { profile?: unknown } | null;
        if (toPublicVenueProfile(settings?.profile).showFloorPlan !== true) {
          return reply.send({ data: { enabled: false, tables: [] } });
        }

        const plan = await floorPlanService.getActiveByVenueId(venue.id);
        const tables = (plan?.tables ?? [])
          .filter((t) => t.isActive && t.shapeMetadata)
          .map((t) => {
            const m = t.shapeMetadata!;
            return {
              shape: m.shape,
              x: m.x,
              y: m.y,
              width: m.width,
              height: m.height,
              rotation: m.rotation ?? 0,
            };
          });
        return reply.send({ data: { enabled: true, tables } });
      }
    )
  );
};
