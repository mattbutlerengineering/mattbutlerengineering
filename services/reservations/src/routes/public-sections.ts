import type { FastifyPluginAsync } from "fastify";
import type { ApiResponse, PublicSection, createProblemDetails } from "@mbe/types";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";

/**
 * Explicit response allowlist: only guest-selectable sections' public fields
 * (`id`, `name`, `color`, `sortOrder`) ever cross the wire (#10485).
 */
const publicSectionsResponseJsonSchema = {
  type: "object",
  properties: {
    data: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          color: { type: "string" },
          sortOrder: { type: "integer" },
        },
        required: ["id", "name", "color", "sortOrder"],
      },
    },
  },
  required: ["data"],
} as const;

export const publicSectionsRoutes: FastifyPluginAsync = async (fastify) => {
  const { floorPlanSectionService } = fastify.services;

  fastify.get<{
    Params: { slug: string };
    Reply: ApiResponse<PublicSection[]> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/sections",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "List guest-selectable sections on the venue's active floor plan (public)",
        tags: ["Public"],
        params: {
          type: "object",
          properties: { slug: { type: "string" } },
          required: ["slug"],
        },
        response: {
          200: publicSectionsResponseJsonSchema,
        },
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
      async (_request, reply, { venueId }) => {
        const sections = await floorPlanSectionService.listPublicSelectable(venueId);
        return reply.send({ data: sections });
      }
    )
  );
};
