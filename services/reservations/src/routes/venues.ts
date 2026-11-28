import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import type {
  Venue,
  VenueGroup,
  PublicVenue,
  CreateVenueRequest,
  UpdateVenueRequest,
  CreateVenueGroupRequest,
  UpdateVenueGroupRequest,
  ApiResponse,
  ProblemDetails,
  PaginatedResponse,
  TableStatusDelta,
} from "@mbe/types";
import {
  createProblemDetails,
  listVenueGroupsQueryJsonSchema,
  createVenueGroupBodyJsonSchema,
  updateVenueGroupBodyJsonSchema,
  listVenuesQueryJsonSchema,
  createVenueBodyJsonSchema,
  updateVenueBodyJsonSchema,
  publicVenueJsonSchema,
  OperatingHoursWriteSchema,
} from "@mbe/types";
import {
  requireAuth,
  requireAdmin,
  requireVenueCreateAccess,
  hasPermission,
} from "@mbe/auth/fastify";
import { parsePaginationQuery, createListResponseSchema } from "@mbe/database";
import {
  VenueBootstrapForbiddenError,
  VenueCapReachedError,
  MAX_VENUES_PER_ACCOUNT,
} from "../services/venue.js";
import { tableStatusService } from "../services/table-status.js";
import { venueScoped } from "./venue-scope.js";
import { publicVenueScoped } from "./public-venue-scope.js";

/**
 * Fastify's JSON-schema body validation cannot express "HH:MM unless closed",
 * so the operating-hours open-day rule (#7583) runs here. Returns the 400
 * detail, or null when the hours are absent or valid.
 */
function operatingHoursError(operatingHours: unknown): string | null {
  if (operatingHours === undefined || operatingHours === null) return null;
  const result = OperatingHoursWriteSchema.safeParse(operatingHours);
  if (result.success) return null;
  const issue = result.error.issues[0];
  return `Invalid operatingHours at ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`;
}

/**
 * The venue self-routes address the venue by its own `:id`. Membership is
 * decided on that raw id (no resolve), and the route then runs inside that
 * venue's RLS context (`venue_isolation` is keyed on the row's own `id`).
 */
const venueFromRouteId = { venue: { from: "params", field: "id" } } as const;
const venueManagerFromRouteId = { ...venueFromRouteId, access: "manager" } as const;

/**
 * Per-identity cap on venue creation. The bootstrap case admits callers who
 * hold no venue at all, so this endpoint is reachable by any authenticated
 * account — the one venue route where that is true.
 *
 * Keyed by the verified `sub` rather than the IP so a shared egress address
 * (office NAT, mobile carrier) cannot let one abuser lock out everyone behind
 * it. That is why it cannot be enforced at the limiter's default `onRequest`
 * timing, which runs before authentication: `request.user` is still undefined
 * there and every caller would collapse into one bucket.
 *
 * It is applied by hand in a preHandler rather than through the route's
 * `config.rateLimit` — see `enforceVenueCreateLimit` in `venueRoutes` for why
 * that distinction is load-bearing rather than stylistic.
 */
export const VENUE_CREATE_RATE_LIMIT = { max: 5, timeWindow: "1 minute" } as const;

/**
 * A transaction that lost a serialization race. Prisma surfaces this as
 * `P2034`; the underlying Postgres SQLSTATE is `40001`. Both are checked
 * because a raw-query path would carry the SQLSTATE instead.
 */
function isWriteConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === "P2034" || code === "40001";
}

export const venueRoutes: FastifyPluginAsync = async (fastify) => {
  // Domain services come from the buildApp seam (issue #3357); tests inject fakes
  // via buildApp({ services }).
  const { venueService, venueGroupService } = fastify.services;

  // Enforced by hand through `createRateLimit` rather than as a second
  // rate-limit hook, because @fastify/rate-limit runs at most ONE limiter per
  // request: `rateLimitRequestHandler` sets a `rateLimitRan` flag on the
  // request and every later limiter short-circuits (index.js:319-327, v11.2.0).
  // `createRateLimit` bypasses that flag, so this cap composes with the
  // service-wide one instead of displacing it.
  const venueCreateLimiter = fastify.createRateLimit({
    ...VENUE_CREATE_RATE_LIMIT,
    keyGenerator: (request: FastifyRequest) => request.user?.raw.sub ?? request.ip,
  });

  const enforceVenueCreateLimit: preHandlerAsyncHookHandler = async (request, reply) => {
    const limit = await venueCreateLimiter(request);
    // `isAllowed: true` is the allow-list branch and carries no counters; it is
    // the discriminant that narrows the rest of the fields into existence.
    if (limit.isAllowed || !limit.isExceeded) return;

    reply.header("Retry-After", limit.ttlInSeconds);
    return reply.status(429).send({
      type: "https://httpproblems.com/http-status/429",
      title: "Too Many Requests",
      status: 429,
      detail: `Rate limit exceeded. Retry after ${limit.ttlInSeconds} seconds.`,
      retryAfter: limit.ttlInSeconds,
    });
  };

  fastify.addSchema(publicVenueJsonSchema);

  // ============ VENUE GROUP ROUTES ============

  // List venue groups
  fastify.get<{
    Querystring: { page?: string; limit?: string };
    Reply: PaginatedResponse<VenueGroup>;
  }>(
    "/groups",
    {
      preHandler: [requireAuth, requireAdmin],
      schema: {
        summary: "List all venue groups",
        operationId: "listVenueGroups",
        description: "Retrieve a paginated list of all venue groups.",
        tags: ["Venue Groups"],
        querystring: listVenueGroupsQueryJsonSchema,
        response: {
          200: {
            description: "Successful response with paginated venue group list",
            ...createListResponseSchema("VenueGroup#"),
          },
          500: {
            description: "Internal server error",
            $ref: "Error#",
          },
        },
      },
    },
    async (request) => {
      const { page, limit } = parsePaginationQuery(request.query);
      return venueGroupService.list(page, limit);
    }
  );

  // Get venue group by ID
  fastify.get<{
    Params: { id: string };
    Reply: ApiResponse<VenueGroup> | ProblemDetails;
  }>(
    "/groups/:id",
    {
      preHandler: [requireAuth, requireAdmin],
      schema: {
        summary: "Get venue group by ID",
        operationId: "getVenueGroupById",
        description: "Retrieve a single venue group by its unique identifier.",
        tags: ["Venue Groups"],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique venue group identifier",
            },
          },
          required: ["id"],
        },
        response: {
          200: {
            description: "Venue group found",
            type: "object",
            properties: {
              data: { $ref: "VenueGroup#" },
            },
          },
          404: {
            description: "Venue group not found",
            $ref: "Error#",
          },
        },
      },
    },
    async (request, reply) => {
      const group = await venueGroupService.getById(request.params.id);
      if (!group) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Venue group not found"));
      }
      return { data: group };
    }
  );

  // Create venue group (requires auth)
  fastify.post<{
    Body: CreateVenueGroupRequest;
    Reply: ApiResponse<VenueGroup> | ProblemDetails;
  }>(
    "/groups",
    {
      preHandler: [requireAuth, requireAdmin],
      schema: {
        summary: "Create a new venue group",
        operationId: "createVenueGroup",
        description: "Create a new venue group. Requires authentication.",
        tags: ["Venue Groups"],
        security: [{ bearerAuth: [] }],
        body: createVenueGroupBodyJsonSchema,
        response: {
          201: {
            description: "Venue group created successfully",
            type: "object",
            properties: {
              data: { $ref: "VenueGroup#" },
            },
          },
          400: {
            description: "Invalid request body or slug already exists",
            $ref: "Error#",
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const group = await venueGroupService.create(request.body);
        return reply.code(201).send({ data: group });
      } catch (error) {
        if (error instanceof Error && error.message.includes("Unique constraint")) {
          return reply
            .code(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                "A venue group with this slug already exists"
              )
            );
        }
        throw error;
      }
    }
  );

  // Update venue group (requires auth)
  fastify.patch<{
    Params: { id: string };
    Body: UpdateVenueGroupRequest;
    Reply: ApiResponse<VenueGroup> | ProblemDetails;
  }>(
    "/groups/:id",
    {
      preHandler: [requireAuth, requireAdmin],
      schema: {
        summary: "Update a venue group",
        operationId: "updateVenueGroup",
        description:
          "Update an existing venue group. Only provided fields will be updated. Requires authentication.",
        tags: ["Venue Groups"],
        security: [{ bearerAuth: [] }],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique venue group identifier",
            },
          },
          required: ["id"],
        },
        body: updateVenueGroupBodyJsonSchema,
        response: {
          200: {
            description: "Venue group updated successfully",
            type: "object",
            properties: {
              data: { $ref: "VenueGroup#" },
            },
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
          404: {
            description: "Venue group not found",
            $ref: "Error#",
          },
        },
      },
    },
    async (request, reply) => {
      const group = await venueGroupService.update(request.params.id, request.body);
      if (!group) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Venue group not found"));
      }
      return { data: group };
    }
  );

  // Delete venue group (requires auth)
  fastify.delete<{
    Params: { id: string };
  }>(
    "/groups/:id",
    {
      preHandler: [requireAuth, requireAdmin],
      schema: {
        summary: "Delete a venue group",
        operationId: "deleteVenueGroup",
        description:
          "Delete a venue group. This will fail if the group has venues. Requires authentication.",
        tags: ["Venue Groups"],
        security: [{ bearerAuth: [] }],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique venue group identifier",
            },
          },
          required: ["id"],
        },
        response: {
          204: {
            description: "Venue group deleted successfully",
            type: "null",
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
          404: {
            description: "Venue group not found",
            $ref: "Error#",
          },
          409: {
            description: "Venue group has venues and cannot be deleted",
            $ref: "Error#",
          },
        },
      },
    },
    async (request, reply) => {
      const deleted = await venueGroupService.delete(request.params.id);
      if (!deleted) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Venue group not found"));
      }
      return reply.code(204).send();
    }
  );

  // ============ VENUE ROUTES ============

  // List venues
  fastify.get<{
    Querystring: { page?: string; limit?: string; venueGroupId?: string };
    Reply: PaginatedResponse<Venue> | ProblemDetails;
  }>(
    "/",
    {
      preHandler: requireAuth,
      schema: {
        summary: "List venues visible to the caller",
        operationId: "listVenues",
        description:
          "Returns the venues the authenticated caller may see: platform admins get every venue, " +
          "other operators get only the venues they are a member of (own or were invited to). " +
          "Optionally filter by venue group.",
        tags: ["Venues"],
        security: [{ bearerAuth: [] }],
        querystring: listVenuesQueryJsonSchema,
        response: {
          200: {
            description: "Successful response with paginated venue list",
            ...createListResponseSchema("Venue#"),
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
          500: {
            description: "Internal server error",
            $ref: "Error#",
          },
        },
      },
    },
    async (request, reply) => {
      const { page, limit } = parsePaginationQuery(request.query);
      const { venueGroupId } = request.query;
      const user = request.user;

      // requireAuth guarantees an identity; this satisfies the type narrower
      // and fails closed if the guard is ever removed.
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }

      // Platform admins are scoped to every venue (matches requireVenueAccess,
      // ADR-020); everyone else sees only venues they belong to.
      if (hasPermission(user, "admin")) {
        return venueService.list(page, limit, venueGroupId);
      }
      return venueService.listForMember(user.raw.sub, page, limit, venueGroupId);
    }
  );

  // Get venue by ID
  fastify.get<{
    Params: { id: string };
    Reply: ApiResponse<Venue> | ProblemDetails;
  }>(
    "/:id",
    {
      preHandler: requireAuth,
      schema: {
        summary: "Get venue by ID",
        operationId: "getVenueById",
        description: "Retrieve a single venue by its unique identifier.",
        tags: ["Venues"],
        security: [{ bearerAuth: [] }],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique venue identifier",
            },
          },
          required: ["id"],
        },
        response: {
          200: {
            description: "Venue found",
            type: "object",
            properties: {
              data: { $ref: "Venue#" },
            },
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
          403: {
            description: "Caller does not have access to this venue",
            $ref: "Error#",
          },
          404: {
            description: "Venue not found",
            $ref: "Error#",
          },
        },
      },
    },
    venueScoped(venueFromRouteId, async (_request, reply, { venueId }) => {
      const venue = await venueService.getById(venueId);
      if (!venue) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
      }
      return { data: venue };
    })
  );

  // Get current derived table-status snapshot for the venue (staff-only —
  // reconnect resync for the floor plan's live status map, #3931)
  fastify.get<{
    Params: { id: string };
    Reply: ApiResponse<TableStatusDelta[]> | ProblemDetails;
  }>(
    "/:id/table-statuses",
    {
      preHandler: requireAuth,
      schema: {
        summary: "Get current table-status snapshot for a venue",
        operationId: "getVenueTableStatuses",
        description:
          "Returns the current derived display status for every table in the venue — " +
          "the snapshot a reconnecting SSE client refetches to replace any " +
          "table-status:changed deltas lost while disconnected.",
        tags: ["Venues"],
        security: [{ bearerAuth: [] }],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique venue identifier",
            },
          },
          required: ["id"],
        },
        response: {
          200: {
            description: "Current table-status snapshot",
            type: "object",
            properties: {
              data: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    tableId: { type: "string" },
                    status: {
                      type: "string",
                      enum: ["available", "seated", "needs-bussing", "reserved-soon"],
                    },
                  },
                  required: ["tableId", "status"],
                },
              },
            },
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
          403: {
            description: "Caller does not have access to this venue",
            $ref: "Error#",
          },
        },
      },
    },
    venueScoped(venueFromRouteId, async (_request, _reply, { venueId }) => ({
      data: await tableStatusService.getSnapshot(venueId),
    }))
  );

  // Get venue by slug (unauthenticated — curated public projection, #4022).
  // This is the booking widget's venue-resolution entry point; it must never
  // return the internal Venue (venueGroup, venueGroupId, raw settings blob).
  fastify.get<{
    Params: { slug: string };
    Reply: ApiResponse<PublicVenue> | ProblemDetails;
  }>(
    "/by-slug/:slug",
    {
      schema: {
        summary: "Get public venue projection by slug",
        operationId: "getVenueBySlug",
        description:
          "Retrieve a venue's curated public projection by its URL-friendly slug. Used for public booking URLs.",
        tags: ["Venues"],
        params: {
          type: "object",
          properties: {
            slug: {
              type: "string",
              description: "Venue slug",
            },
          },
          required: ["slug"],
        },
        response: {
          200: {
            description: "Venue found",
            type: "object",
            properties: {
              data: { $ref: "PublicVenue#" },
            },
          },
          404: {
            description: "Venue not found",
            $ref: "Error#",
          },
        },
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: () => ({ title: "Not Found", detail: "Venue not found" }),
      },
      async (request, reply) => {
        const { slug } = request.params;

        // ADR-026 §3.3 item 3: resolve via the SECURITY DEFINER function, then
        // run the actual lookup inside that venue's RLS context — this route
        // has no `requireVenueAccess` guard (unauthenticated by design), so the
        // slug is the only signal available.

        const venue = await venueService.getPublicBySlug(slug);
        if (!venue) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
        }
        return { data: venue };
      }
    )
  );

  // Create venue (requires auth)
  fastify.post<{
    Body: CreateVenueRequest;
    Reply: ApiResponse<Venue> | ProblemDetails;
  }>(
    "/",
    {
      // ADR-020 third case (amended #10445): admins, PLUS an authenticated identity
      // holding no venue membership (first venue) or an owner/manager one (another). Every
      // other venue route keeps requireAdmin / requireVenueAccess unchanged.
      // No `config.rateLimit` here, deliberately. Declaring one *replaces* the
      // service-wide onRequest limiter for this route, and this route's cap has
      // to key on the verified `sub` — which only exists after requireAuth. The
      // shipped combination (`config.rateLimit` at `hook: "preHandler"`) left
      // the whole anonymous surface of a public POST unbounded: schema
      // validation and requireAuth both answer before that hook runs. Measured
      // against the deployed service 2026-08-23 — `GET /api/v1/venues` carried
      // `x-ratelimit-limit: 100`, `POST /api/v1/venues` carried no rate-limit
      // headers at all. Leaving `config.rateLimit` off restores the service-wide
      // limiter; the per-identity cap is enforced by the preHandler below.
      preHandler: [
        requireAuth,
        enforceVenueCreateLimit,
        requireVenueCreateAccess(fastify.hasAnyVenueMembership, fastify.hasManagingVenueMembership),
      ],
      schema: {
        summary: "Create a new venue",
        operationId: "createVenue",
        description: "Create a new venue. Requires authentication.",
        tags: ["Venues"],
        security: [{ bearerAuth: [] }],
        body: createVenueBodyJsonSchema,
        response: {
          201: {
            description: "Venue created successfully",
            type: "object",
            properties: {
              data: { $ref: "Venue#" },
            },
          },
          400: {
            description: "Invalid request body or slug already exists",
            $ref: "Error#",
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
        },
      },
    },
    async (request, reply) => {
      const hoursError = operatingHoursError(request.body.operatingHours);
      if (hoursError) {
        return reply.code(400).send(createProblemDetails(400, "Bad Request", hoursError));
      }
      const isAdmin = request.user ? hasPermission(request.user, "admin") : false;
      if (request.body.venueGroupId !== undefined && !isAdmin) {
        // Same rule PATCH /:id applies: placing a venue in a venue group is
        // platform authority, and the first-venue bootstrap admits non-admins.
        return reply
          .code(403)
          .send(
            createProblemDetails(
              403,
              "Forbidden",
              "Admin role required to place a venue in a venue group"
            )
          );
      }
      try {
        // requireVenueCreateAccess ran, so request.user is set; seed the creator
        // as the venue owner (VenueMembership) so it appears in their scoped
        // list (#3069). The guard read membership OUTSIDE the transaction that
        // establishes it, so the service re-checks inside — but only for
        // non-admins, which is why the caller's role is threaded through.
        const venue = await venueService.create(request.body, request.user?.raw.sub, { isAdmin });
        return reply.code(201).send({ data: venue });
      } catch (error) {
        if (error instanceof VenueCapReachedError) {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                "Forbidden",
                `An account can create at most ${MAX_VENUES_PER_ACCOUNT} venues`,
                "urn:mbe:problem:venue-cap-reached"
              )
            );
        }
        if (error instanceof VenueBootstrapForbiddenError) {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                "Forbidden",
                "Only an owner or manager of an existing venue can create another venue"
              )
            );
        }
        // Serializable isolation aborts the loser of a concurrent bootstrap
        // (Prisma P2034 / Postgres 40001). That is retryable, not a server bug.
        if (isWriteConflict(error)) {
          return reply
            .code(409)
            .send(
              createProblemDetails(
                409,
                "Conflict",
                "Concurrent venue creation conflicted; retry the request"
              )
            );
        }
        if (error instanceof Error && error.message.includes("Unique constraint")) {
          return reply
            .code(400)
            .send(
              createProblemDetails(400, "Bad Request", "A venue with this slug already exists")
            );
        }
        throw error;
      }
    }
  );

  // Update venue (requires auth)
  fastify.patch<{
    Params: { id: string };
    Body: UpdateVenueRequest;
    Reply: ApiResponse<Venue> | ProblemDetails;
  }>(
    "/:id",
    {
      preHandler: requireAuth,
      schema: {
        summary: "Update a venue",
        operationId: "updateVenue",
        description:
          "Update an existing venue. Only provided fields will be updated. Requires a Manager (owner or manager) membership of the venue, or the admin role.",
        tags: ["Venues"],
        security: [{ bearerAuth: [] }],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique venue identifier",
            },
          },
          required: ["id"],
        },
        body: updateVenueBodyJsonSchema,
        response: {
          200: {
            description: "Venue updated successfully",
            type: "object",
            properties: {
              data: { $ref: "Venue#" },
            },
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
          403: {
            description:
              "Caller is not a Manager (owner or manager) of this venue, or is not an admin and is changing the venue's venue group",
            $ref: "Error#",
          },
          404: {
            description: "Venue not found",
            $ref: "Error#",
          },
        },
      },
    },
    // Venue configuration write: needs Manager (owner or manager membership,
    // #7509); staff/Host members are refused, admins bypass.
    venueScoped(venueManagerFromRouteId, async (request, reply, { venueId, isAdmin }) => {
      const { venueGroupId } = request.body;

      // The tonight note is guest-facing copy, so only an owner (or an admin)
      // may change it. `settings` is replaced wholesale, so any write that
      // would alter the stored note counts, including one that omits it.
      if (request.body.settings !== undefined && !isAdmin) {
        const callerRole = await request.server.venueRoleLookup(
          request.user?.raw.sub ?? "",
          venueId
        );
        if (callerRole !== "owner") {
          const current = await venueService.getById(venueId);
          const storedNote = current?.settings?.tonightNote ?? "";
          const incomingNote = request.body.settings?.tonightNote ?? "";
          if (storedNote !== incomingNote) {
            return reply
              .code(403)
              .send(
                createProblemDetails(
                  403,
                  "Forbidden",
                  "Owner role required to edit the tonight note"
                )
              );
          }
        }
      }

      const hoursError = operatingHoursError(request.body.operatingHours);
      if (hoursError) {
        return reply.code(400).send(createProblemDetails(400, "Bad Request", hoursError));
      }

      if (venueGroupId !== undefined && !isAdmin) {
        // Manager scope proves a per-venue role, never platform authority.
        // Re-parenting a venue into a different venue group is an
        // org-hierarchy-defining mutation, the same class as venue-group CRUD
        // and venue creation, both admin-gated in this file. Every other
        // editable field stays open to Managers, so the check is scoped to an
        // actual CHANGE of venueGroupId rather than gating the whole route.
        const current = await venueService.getById(venueId);
        // A venue that does not exist is not a reassignment — fall through so
        // the update below surfaces the existing 404.
        if (current && (venueGroupId ?? null) !== current.venueGroupId) {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                "Forbidden",
                "Admin role required to change a venue's venue group"
              )
            );
        }
      }

      const venue = await venueService.update(venueId, request.body);
      if (!venue) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
      }
      return { data: venue };
    })
  );

  // Delete venue (requires auth)
  fastify.delete<{
    Params: { id: string };
  }>(
    "/:id",
    {
      preHandler: [requireAuth, requireAdmin],
      schema: {
        summary: "Delete a venue",
        operationId: "deleteVenue",
        description:
          "Delete a venue. Floor plans and tables with no bookings are deleted with it; this fails if a table has a reservation or hold, or the venue has guests or menus. Requires authentication.",
        tags: ["Venues"],
        security: [{ bearerAuth: [] }],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique venue identifier",
            },
          },
          required: ["id"],
        },
        response: {
          204: {
            description: "Venue deleted successfully",
            type: "null",
          },
          401: {
            description: "Authentication required",
            $ref: "Error#",
          },
          404: {
            description: "Venue not found",
            $ref: "Error#",
          },
          409: {
            description: "Venue has bookings, guests or menus and cannot be deleted",
            $ref: "Error#",
          },
        },
      },
    },
    // requireAdmin above is the gate (an admin always passes membership); the
    // scope only puts the delete inside the venue's own RLS context.
    venueScoped(venueFromRouteId, async (_request, reply, { venueId }) => {
      const outcome = await venueService.delete(venueId);
      if (outcome === "not_found") {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
      }
      if (outcome === "has_dependents") {
        return reply
          .code(409)
          .send(
            createProblemDetails(
              409,
              "Conflict",
              "Venue has bookings, guests or menus and cannot be deleted"
            )
          );
      }
      return reply.code(204).send();
    })
  );
};
