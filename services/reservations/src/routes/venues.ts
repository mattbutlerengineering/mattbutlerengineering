import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import type {
  Venue,
  VenueGroup,
  PublicVenue,
  CreateVenueRequest,
  UpdateVenueRequest,
  ApiResponse,
  ProblemDetails,
  PaginatedResponse,
  TableStatusDelta,
} from "@mbe/types";
import {
  takesDepositsIn,
  createProblemDetails,
  venueGroupEndpoints,
  venueGroupTonightEndpoint,
  listVenuesQueryJsonSchema,
  createVenueBodyJsonSchema,
  updateVenueBodyJsonSchema,
  publicVenueJsonSchema,
  OperatingHoursWriteSchema,
  CreateVenueBodySchema,
  UpdateVenueBodySchema,
  ListVenueGroupsQuerySchema,
  CreateVenueGroupBodySchema,
  UpdateVenueGroupBodySchema,
} from "@mbe/types";
import {
  requireAuth,
  requireAdmin,
  requireVenueCreateAccess,
  hasPermission,
  type VenueRole,
} from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { parsePaginationQuery, createListResponseSchema, toPaginationMeta } from "@mbe/database";
import {
  VenueBootstrapForbiddenError,
  VenueCapReachedError,
  VenueGroupHasVenuesError,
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

// Check the wire representation before Ajv can coerce digit strings or single-element arrays.
const validateVenueWrite: preHandlerAsyncHookHandler = async (request, reply) => {
  const schema = request.method === "POST" ? CreateVenueBodySchema : UpdateVenueBodySchema;
  const result = schema.safeParse(request.body);
  if (!result.success) {
    const issue = result.error.issues[0];
    return reply
      .code(400)
      .send(
        createProblemDetails(
          400,
          "Bad Request",
          `Invalid request body at ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`
        )
      );
  }
};

const GROUP_NAME_COLLATOR = new Intl.Collator("en-US");

async function loadCallerVenueRoles(
  request: FastifyRequest,
  listForMember: (
    userSub: string,
    page: number,
    limit: number,
    venueGroupId?: string
  ) => Promise<PaginatedResponse<Venue>>,
  userSub: string,
  venueGroupId?: string
): Promise<Array<{ venue: Venue; role: VenueRole | null }>> {
  const memberVenues = await listForMember(userSub, 1, 100, venueGroupId);
  return Promise.all(
    memberVenues.data.map(async (venue) => ({
      venue,
      role: await request.server.venueRoleLookup(userSub, venue.id),
    }))
  );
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
  // Each registers from its `venueGroupEndpoints` definition (#9657), which declares
  // the request schemas, the success response and the error statuses.

  // List venue groups
  registerEndpoint(fastify, venueGroupEndpoints.list, {
    docs: {
      summary: "List venue groups visible to the caller",
      operationId: "listVenueGroups",
      description:
        "Retrieve a paginated list of venue groups. Admins see all groups; operators see groups linked to venues they belong to.",
      tags: ["Venue Groups"],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      const parsedQuery = ListVenueGroupsQuerySchema.safeParse(request.query);
      const { page, limit } = parsePaginationQuery(parsedQuery.success ? parsedQuery.data : {});
      if (hasPermission(user, "admin")) {
        return venueGroupService.list(page, limit);
      }
      const memberVenues = await venueService.listForMember(user.raw.sub, 1, 100);
      const byId = new Map<string, VenueGroup>();
      for (const venue of memberVenues.data) {
        if (venue.venueGroup) {
          byId.set(venue.venueGroup.id, venue.venueGroup);
        }
      }
      const groups = [...byId.values()].sort((a, b) => GROUP_NAME_COLLATOR.compare(a.name, b.name));
      const start = (page - 1) * limit;
      return {
        data: groups.slice(start, start + limit),
        pagination: toPaginationMeta(page, limit, groups.length),
      };
    },
  });

  // Get venue group by ID
  registerEndpoint(fastify, venueGroupEndpoints.get, {
    docs: {
      summary: "Get venue group by ID",
      operationId: "getVenueGroupById",
      description: "Retrieve a single venue group by its unique identifier.",
      tags: ["Venue Groups"],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      const group = await venueGroupService.getById(request.params.id);
      if (!group) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Venue group not found"));
      }
      if (!hasPermission(user, "admin")) {
        const memberVenues = await venueService.listForMember(user.raw.sub, 1, 100, group.id);
        if (memberVenues.data.length === 0) {
          return reply
            .code(403)
            .send(
              createProblemDetails(403, "Forbidden", "You do not have access to this venue group")
            );
        }
      }
      return { data: group };
    },
  });

  // Create venue group (requires auth)
  registerEndpoint(fastify, venueGroupEndpoints.create, {
    docs: {
      summary: "Create a new venue group",
      operationId: "createVenueGroup",
      description:
        "Create a new venue group. Requires platform admin or owner role on at least one venue.",
      tags: ["Venue Groups"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      if (!hasPermission(user, "admin")) {
        const roles = await loadCallerVenueRoles(request, venueService.listForMember, user.raw.sub);
        if (!roles.some((entry) => entry.role === "owner")) {
          return reply
            .code(403)
            .send(
              createProblemDetails(403, "Forbidden", "Owner role required to create a venue group")
            );
        }
      }
      const parsedBody = CreateVenueGroupBodySchema.safeParse(request.body);
      if (!parsedBody.success) {
        const issue = parsedBody.error.issues[0];
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `Invalid request body at ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`
            )
          );
      }
      try {
        const group = await venueGroupService.create(parsedBody.data);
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
    },
  });

  // Update venue group (requires auth)
  registerEndpoint(fastify, venueGroupEndpoints.update, {
    docs: {
      summary: "Update a venue group",
      operationId: "updateVenueGroup",
      description:
        "Update an existing venue group. Only provided fields will be updated. Owners may edit all fields; managers may edit non-destructive settings.",
      tags: ["Venue Groups"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      const parsedBody = UpdateVenueGroupBodySchema.safeParse(request.body);
      if (!parsedBody.success) {
        const issue = parsedBody.error.issues[0];
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `Invalid request body at ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`
            )
          );
      }
      const body = parsedBody.data;
      if (!hasPermission(user, "admin")) {
        const roles = await loadCallerVenueRoles(
          request,
          venueService.listForMember,
          user.raw.sub,
          request.params.id
        );
        const isOwner = roles.some((entry) => entry.role === "owner");
        const isManager = roles.some((entry) => entry.role === "manager");
        if (!isOwner && !isManager) {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                "Forbidden",
                "Owner or manager role required to edit venue group settings"
              )
            );
        }
        const touchesIdentity = body.name !== undefined || body.slug !== undefined;
        if (touchesIdentity && !isOwner) {
          return reply
            .code(403)
            .send(
              createProblemDetails(403, "Forbidden", "Owner role required to rename a venue group")
            );
        }
      }
      const group = await venueGroupService.update(request.params.id, body);
      if (!group) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Venue group not found"));
      }
      return { data: group };
    },
  });

  // Delete venue group (requires auth)
  registerEndpoint(fastify, venueGroupEndpoints.delete, {
    docs: {
      summary: "Delete a venue group",
      operationId: "deleteVenueGroup",
      description:
        "Delete a venue group. Fails with 409 if the group still has linked venues without deleting any venue.",
      tags: ["Venue Groups"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      if (!hasPermission(user, "admin")) {
        const roles = await loadCallerVenueRoles(
          request,
          venueService.listForMember,
          user.raw.sub,
          request.params.id
        );
        if (!roles.some((entry) => entry.role === "owner")) {
          return reply
            .code(403)
            .send(
              createProblemDetails(403, "Forbidden", "Owner role required to delete a venue group")
            );
        }
      }
      try {
        const deleted = await venueGroupService.delete(request.params.id);
        if (!deleted) {
          return reply
            .code(404)
            .send(createProblemDetails(404, "Not Found", "Venue group not found"));
        }
        return reply.code(204).send();
      } catch (error) {
        if (error instanceof VenueGroupHasVenuesError) {
          return reply
            .code(409)
            .send(
              createProblemDetails(409, "Conflict", "Venue group has venues and cannot be deleted")
            );
        }
        throw error;
      }
    },
  });

  // ============ VENUE ROUTES ============

  // List venues
  fastify.get<{
    Querystring: { page?: string; limit?: string; venueGroupId?: string };
    Reply: PaginatedResponse<Venue> | ProblemDetails;
  }>(
    "/",
    {
      preValidation: requireAuth,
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
      preValidation: requireAuth,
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
      preValidation: requireAuth,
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
      preValidation: [requireAuth, validateVenueWrite],
      preHandler: [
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
              createProblemDetails(
                400,
                "Bad Request",
                "A venue with this slug already exists",
                "urn:mbe:problem:venue-slug-taken"
              )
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
      preValidation: [requireAuth, validateVenueWrite],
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
          400: {
            description: "Invalid request body",
            $ref: "Error#",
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
      // Validate the final body after Fastify applies defaults and coercions.
      const parsedBody = UpdateVenueBodySchema.safeParse(request.body);
      if (!parsedBody.success) {
        const issue = parsedBody.error.issues[0];
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `Invalid request body at ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`
            )
          );
      }

      const body = parsedBody.data as UpdateVenueRequest;
      const { venueGroupId } = body;

      let loadedCurrent: Venue | null | undefined;
      const getCurrentVenue = async (): Promise<Venue | null> => {
        if (loadedCurrent === undefined) {
          loadedCurrent = await venueService.getById(venueId);
        }
        return loadedCurrent;
      };

      // The tonight note is guest-facing copy, so only an owner (or an admin)
      // may change it. `settings` is replaced wholesale, so any write that
      // would alter the stored note counts (including omitting it). Under
      // `settingsPatch`, only payloads that explicitly name `tonightNote` count.
      const touchesTonightNote =
        body.settings !== undefined ||
        (body.settingsPatch !== undefined &&
          Object.prototype.hasOwnProperty.call(body.settingsPatch, "tonightNote"));
      if (touchesTonightNote && !isAdmin) {
        const callerRole = await request.server.venueRoleLookup(
          request.user?.raw.sub ?? "",
          venueId
        );
        if (callerRole !== "owner") {
          const current = await getCurrentVenue();
          const storedNote = current?.settings?.tonightNote ?? "";
          const incomingNote =
            body.settings !== undefined
              ? (body.settings?.tonightNote ?? "")
              : (body.settingsPatch?.tonightNote ?? "");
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

      const hoursError = operatingHoursError(body.operatingHours);
      if (hoursError) {
        return reply.code(400).send(createProblemDetails(400, "Bad Request", hoursError));
      }

      // Enforce cross-field deposit invariants against the merged stored + incoming state
      // so partial PATCH payloads cannot enable deposits without a valid type and amount
      // or lower/null the type/amount while deposits remain enabled.
      if (
        body.depositEnabled !== undefined ||
        body.depositType !== undefined ||
        body.depositAmountCents !== undefined ||
        body.currencyCode !== undefined
      ) {
        const current = await getCurrentVenue();
        if (!current) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
        }
        const effectiveEnabled =
          body.depositEnabled !== undefined
            ? body.depositEnabled
            : (current.depositEnabled ?? false);
        const effectiveType =
          body.depositType !== undefined ? body.depositType : (current.depositType ?? null);
        const effectiveAmount =
          body.depositAmountCents !== undefined
            ? body.depositAmountCents
            : (current.depositAmountCents ?? null);

        const changesDepositOrCurrency =
          body.depositEnabled !== undefined ||
          (body.currencyCode !== undefined && body.currencyCode !== current.currencyCode);
        if (
          effectiveEnabled &&
          changesDepositOrCurrency &&
          !takesDepositsIn(body.currencyCode ?? current.currencyCode)
        ) {
          return reply
            .code(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                "Deposits are not available in this currency. Turn deposits off first"
              )
            );
        }
        const changesDeposit =
          body.depositEnabled !== undefined ||
          body.depositType !== undefined ||
          body.depositAmountCents !== undefined;
        if (effectiveEnabled && changesDeposit) {
          if (effectiveType === null) {
            return reply
              .code(400)
              .send(
                createProblemDetails(
                  400,
                  "Bad Request",
                  "depositType is required when deposits are enabled"
                )
              );
          }
          if (effectiveAmount === null || effectiveAmount < 100) {
            return reply
              .code(400)
              .send(
                createProblemDetails(
                  400,
                  "Bad Request",
                  "depositAmountCents must be at least 100 when deposits are enabled"
                )
              );
          }
        }
      }

      if (venueGroupId !== undefined && !isAdmin) {
        // Non-admins may only link/unlink a venue they own (#13698). Managers
        // and staff keep the existing 403 (#5515). When linking to a group that
        // already has venues, the caller must also own at least one venue in
        // that target group so no operator can attach to another tenant's group.
        const current = await getCurrentVenue();
        // A venue that does not exist is not a reassignment — fall through so
        // the update below surfaces the existing 404.
        if (current && (venueGroupId ?? null) !== current.venueGroupId) {
          const userSub = request.user?.raw.sub ?? "";
          const callerRole = await request.server.venueRoleLookup(userSub, venueId);
          if (callerRole !== "owner") {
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
          if (venueGroupId !== null) {
            const targetGroup = await venueGroupService.getById(venueGroupId);
            if (!targetGroup) {
              return reply
                .code(404)
                .send(createProblemDetails(404, "Not Found", "Venue group not found"));
            }
            const groupVenues = await venueService.list(1, 100, venueGroupId);
            if (groupVenues.data.length > 0) {
              const targetRoles = await Promise.all(
                groupVenues.data.map((venue) => request.server.venueRoleLookup(userSub, venue.id))
              );
              if (!targetRoles.some((role) => role === "owner")) {
                return reply
                  .code(403)
                  .send(
                    createProblemDetails(
                      403,
                      "Forbidden",
                      "Owner role required in the target venue group to link this venue"
                    )
                  );
              }
            }
          }
        }
      }

      const venue = await venueService.update(venueId, body);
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
      preValidation: requireAuth,
      preHandler: requireAdmin,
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

/**
 * Counts-only Group Tonight portfolio aggregator (#13699), mounted at
 * `VENUE_GROUP_TONIGHT_PREFIX` (`/:groupId/tonight`).
 * Strictly intersects the group's venues with the caller's active memberships and
 * fans out one venue at a time inside `runWithVenueContext`.
 */
export const venueGroupTonightRoutes: FastifyPluginAsync = async (fastify) => {
  const { venueGroupTonightService } = fastify.services;

  registerEndpoint(fastify, venueGroupTonightEndpoint, {
    docs: {
      summary: "Get counts-only tonight metrics for authorized venues in a group",
      operationId: "getVenueGroupTonight",
      description:
        "Returns aggregate booked, seated, and completed covers, active waitlist count and max " +
        "estimated wait, open deposit exposure, lost-demand misses today, and emergency-close " +
        "status for every venue in the group where the caller holds an active membership. Each " +
        "venue computes today in its own IANA timezone and runs inside its own RLS venue context. " +
        "Returns 403 when the caller belongs to no venue in the group. Zero guest PII.",
      tags: ["Venue Groups"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      const outcome = await venueGroupTonightService.getGroupTonight({
        groupId: request.params.groupId,
        userSub: user.raw.sub,
      });
      if (outcome.kind === "forbidden") {
        return reply
          .code(403)
          .send(
            createProblemDetails(403, "Forbidden", "You do not have access to this venue group")
          );
      }
      return { data: outcome.data };
    },
  });
};
