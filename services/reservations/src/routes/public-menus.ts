import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, publicMenuEndpoints } from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { publicVenueScoped } from "./public-venue-scope.js";

/**
 * Guest-facing menus (menus [3/7]). Read-only, unauthenticated, addressed by
 * venue slug through `publicVenueScoped` (ADR-026 §3.3 item 3). Only ACTIVE
 * menus are visible; HIDDEN items never leave the service. Rate limiting is the
 * service-wide limiter — no route-level `config.rateLimit` (gotchas.md §
 * Fastify / rate limiting). Each route registers from its `publicMenuEndpoints`
 * definition (#9657).
 */
export const publicMenuRoutes: FastifyPluginAsync = async (fastify) => {
  const { menuService, venueService } = fastify.services;

  registerEndpoint(fastify, publicMenuEndpoints.list, {
    docs: { summary: "List a venue's active menus", tags: ["Public"] },
    handler: publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (_request, _reply, scope) => ({
        data: await menuService.listPublic(scope.venueId),
      })
    ),
  });

  registerEndpoint(fastify, publicMenuEndpoints.get, {
    docs: { summary: "Get one active menu with sections and items", tags: ["Public"] },
    handler: publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (request, reply, scope) => {
        const [menu, venue] = await Promise.all([
          menuService.getPublicBySlug(scope.venueId, request.params.menuSlug),
          venueService.getPublicConfigBySlug(scope.slug),
        ]);
        if (!menu || !venue) {
          return reply
            .code(404)
            .send(
              createProblemDetails(
                404,
                "Not Found",
                `No menu found with slug '${request.params.menuSlug}'.`
              )
            );
        }
        return { data: { ...menu, currencyCode: venue.currencyCode } };
      }
    ),
  });
};
