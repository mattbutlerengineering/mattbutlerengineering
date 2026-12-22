import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import { createProblemDetails, venueThemeEndpoints } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { extractBrand } from "../lib/extract-brand.js";
import { SafeFetchError, safeFetchPage } from "../lib/safe-fetch.js";
import { venueScoped } from "./venue-scope.js";

const venueFromRouteId = { venue: { from: "params", field: "id" } } as const;

const THEME_EXTRACT_RATE_LIMIT = { max: 5, timeWindow: "1 minute" } as const;

const UNREACHABLE_DETAIL =
  "We couldn't read that website. Check the address, or choose your colours by hand.";

/**
 * Brand Match: reads brand candidates off the venue's own site. Read-only, never
 * touches the database; saving a theme is the venue settings PATCH. Fetching goes
 * through `safeFetchPage` (SSRF-guarded), and the per-user cap is enforced by hand
 * (see gotchas-fastify.md) so it composes with the service-wide limiter.
 */
export const venueThemeRoutes: FastifyPluginAsync = async (fastify) => {
  const limiter = fastify.createRateLimit({
    ...THEME_EXTRACT_RATE_LIMIT,
    keyGenerator: (request: FastifyRequest) => request.user?.raw.sub ?? request.ip,
  });

  const enforceLimit: preHandlerAsyncHookHandler = async (request, reply) => {
    const limit = await limiter(request);
    if (limit.isAllowed || !limit.isExceeded) return;
    reply.header("Retry-After", limit.ttlInSeconds);
    return reply
      .status(429)
      .send(
        createProblemDetails(
          429,
          "Too Many Requests",
          `Rate limit exceeded. Retry after ${limit.ttlInSeconds} seconds.`
        )
      );
  };

  registerEndpoint(fastify, venueThemeEndpoints.extract, {
    docs: { summary: "Read brand colours, fonts and logos off a website", tags: ["Venues"] },
    preValidation: requireAuth,
    preHandler: enforceLimit,
    handler: venueScoped(venueFromRouteId, async (request, reply) => {
      try {
        const page = await safeFetchPage(request.body.url);
        const candidates = extractBrand(
          page.html,
          page.stylesheets.map((s) => s.css),
          page.finalUrl
        );
        return { data: candidates };
      } catch (error) {
        if (error instanceof SafeFetchError) {
          // The code is internal; the guest-facing detail never names an address.
          return reply
            .code(422)
            .send(createProblemDetails(422, "Unprocessable Entity", UNREACHABLE_DETAIL));
        }
        throw error;
      }
    }),
  });
};
