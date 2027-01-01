import type { FastifyPluginAsync } from "fastify";
import {
  FloorPlanProposalBodySchema,
  type CreateFloorPlanRequest,
  type UpdateFloorPlanRequest,
  createProblemDetails,
  floorPlanEndpoints,
  titleForStatus,
} from "@mbe/types";
import { requireAuth, hasPermission } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { parsePaginationQuery } from "@mbe/database";
import { actorNameOf } from "../services/actor-name.js";
import { inNamedVenueContext } from "./named-venue.js";
import { venueScoped } from "./venue-scope.js";
import { staffFailureProblem } from "./booking-refusal.js";

/** 404 `detail` for a floor plan addressed by `:id` or a body `floorPlanId`. */
const FLOOR_PLAN_NOT_FOUND = "Floor plan not found";
/** 409 `detail`s for a floor plan delete the service refused (#8254). */
const DELETE_REFUSED = {
  active: {
    code: "floor-plan-active",
    detail: "Activate another floor plan before deleting this one",
  },
  has_upcoming: {
    code: "floor-plan-has-upcoming",
    detail:
      "Move or cancel the upcoming reservations on this floor plan's tables before deleting it",
  },
  in_use: {
    code: "floor-plan-just-booked",
    detail: "A table on this floor plan was just booked. Try deleting it again.",
  },
} as const;
/** 409 `detail`s for a proposal that wrote nothing (ADR-044: each says what to do). */
const PROPOSAL_REFUSED = {
  blocked:
    "Nothing was saved. Move or cancel the bookings on the blocked tables, or leave those tables out",
  stale:
    "Nothing was saved. Some tables changed since this was proposed: review them and try again",
} as const;
/** 404 `detail` for a table addressed by `:tableId`. */
const TABLE_NOT_FOUND = "Table not found";

/**
 * The venue owning the floor plan addressed by `:id`: by-id actions are scoped
 * to it, and an unknown id is a 403 for non-admins (never leaking existence)
 * and a 404 for admins.
 */
const floorPlanVenue = {
  entity: "floor_plan",
  key: (request: { params: { id: string } }) => request.params.id,
  notFound: FLOOR_PLAN_NOT_FOUND,
} as const;

/**
 * The venue owning the table addressed by `:tableId` — the table being
 * mutated, never the body's floor plan (#5008). No `load`: the service call is
 * the read, and its own `null` keeps the route's 404.
 */
const tableParamVenue = {
  entity: "table",
  key: (request: { params: { tableId: string } }) => request.params.tableId,
  notFound: TABLE_NOT_FOUND,
} as const;

/**
 * Floor plan routes. Each registers from its `floorPlanEndpoints` definition
 * (#9657), which declares the request schemas and the success response.
 */
export const floorPlanRoutes: FastifyPluginAsync = async (fastify) => {
  // Domain services come from the buildApp seam (issue #3357); tests inject fakes
  // via buildApp({ services }).
  const { floorPlanService, floorPlanProposalService, tableService } = fastify.services;

  registerEndpoint(fastify, floorPlanEndpoints.list, {
    docs: {
      summary: "List floor plans visible to the caller",
      description:
        "Returns a paginated list of floor plans. Platform admins see floor plans " +
        "for every venue; other callers are scoped to venues they are a member of. " +
        "Optionally filter by venueId.",
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      const { page, limit } = parsePaginationQuery(request.query);
      const user = request.user;

      // requireAuth guarantees an identity; this satisfies the type narrower
      // and fails closed if the guard is ever removed.
      if (!user) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }

      // Platform admins are scoped to every venue (matches requireVenueAccess,
      // ADR-020); everyone else sees only floor plans for venues they belong to.
      // No guard here: a named venue only scopes the RLS context, and
      // `listForMember` filters a non-admin to their own venues.
      return inNamedVenueContext(request.query.venueId, () =>
        hasPermission(user, "admin")
          ? floorPlanService.list(page, limit, request.query.venueId)
          : floorPlanService.listForMember(user.raw.sub, page, limit, request.query.venueId)
      );
    },
  });

  registerEndpoint(fastify, floorPlanEndpoints.getActiveForVenue, {
    docs: { summary: "Get active floor plan for venue" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "params" }, async (_request, reply, { venueId }) => {
      const floorPlan = await floorPlanService.getActiveByVenueId(venueId);
      if (!floorPlan) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "No active floor plan found for venue"));
      }
      return { data: floorPlan };
    }),
  });

  registerEndpoint(fastify, floorPlanEndpoints.get, {
    docs: { summary: "Get floor plan by ID" },
    preValidation: requireAuth,
    handler: venueScoped(
      { venue: { ...floorPlanVenue, load: (id) => floorPlanService.getById(id) } },
      async (_request, _reply, { entity: floorPlan }) => ({ data: floorPlan })
    ),
  });

  registerEndpoint(fastify, floorPlanEndpoints.create, {
    docs: { summary: "Create floor plan" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "body" }, async (request, reply, { venueId }) => {
      // The write schema leaves `layoutJson` open (saved plans may predate the layout
      // schema); the service stores it as given, as it did when the body was typed by hand.
      const floorPlan = await floorPlanService.create(
        request.body as unknown as CreateFloorPlanRequest
      );
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return reply.code(201).send({ data: floorPlan });
    }),
  });

  registerEndpoint(fastify, floorPlanEndpoints.clone, {
    docs: {
      summary: "Clone floor plan",
      description: "Creates a copy of the floor plan and all its tables.",
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: floorPlanVenue }, async (request, reply) => {
      const cloned = await floorPlanService.clone(request.params.id);
      if (!cloned) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", FLOOR_PLAN_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanCreated(cloned);
      fastify.reservationEvents.emitFloorPlanChanged(cloned.venueId);
      return reply.code(201).send({ data: cloned });
    }),
  });

  registerEndpoint(fastify, floorPlanEndpoints.update, {
    docs: { summary: "Update floor plan" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: floorPlanVenue }, async (request, reply) => {
      const floorPlan = await floorPlanService.update(
        request.params.id,
        request.body as UpdateFloorPlanRequest
      );
      if (!floorPlan) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", FLOOR_PLAN_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanChanged(floorPlan.venueId);
      return { data: floorPlan };
    }),
  });

  registerEndpoint(fastify, floorPlanEndpoints.activate, {
    docs: {
      summary: "Set floor plan as active",
      description: "Activates this floor plan and deactivates all others for the same venue.",
    },
    preValidation: requireAuth,
    handler: venueScoped(
      { venue: { ...floorPlanVenue, load: (id) => floorPlanService.getById(id) } },
      async (_request, reply, { entity: floorPlan }) => {
        let updated;
        try {
          updated = await floorPlanService.setActive(floorPlan.id, floorPlan.venueId);
        } catch (err: unknown) {
          if (
            err instanceof Error &&
            "code" in err &&
            err.code === "FLOOR_PLAN_ACTIVATION_CONFLICT"
          ) {
            return reply.code(409).send(createProblemDetails(409, "Conflict", err.message));
          }
          throw err;
        }
        if (!updated) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", FLOOR_PLAN_NOT_FOUND));
        }
        fastify.reservationEvents.emitFloorPlanChanged(floorPlan.venueId);
        return { data: updated };
      }
    ),
  });

  registerEndpoint(fastify, floorPlanEndpoints.updateTablePositions, {
    docs: {
      summary: "Bulk update table positions",
      description: "Updates the position and metadata for multiple tables in a floor plan.",
    },
    preValidation: requireAuth,
    handler: venueScoped(
      {
        venue: {
          entity: "floor_plan",
          key: (request) => request.body.floorPlanId,
          load: (id) => floorPlanService.getById(id),
          notFound: FLOOR_PLAN_NOT_FOUND,
        },
      },
      async (request, reply, { entity: floorPlan }) => {
        const { floorPlanId, positions } = request.body;

        // The floor plan load above, this cross-venue table scan, and the bulk
        // update itself (which does its own internal floor-plan read, see
        // floor-plan.ts's bulkUpdateTablePositions) all run inside the floor
        // plan's venue context (ADR-026 §3.3 item 2 / #5369 PR 5), so all three
        // succeed under FORCE. Note: once scoped, a genuinely cross-venue
        // `positions[].tableId` becomes invisible here rather than "found,
        // wrong venue" — the 403 below no longer fires for that case, but the
        // attempt still fails (404 "One or more tables not found") because
        // `bulkUpdateTablePositions`'s own UPDATE carries an explicit
        // `t.venue_id = …` predicate independent of RLS.
        const foundTables = await tableService.listVenueIdsByIds(
          positions.map((pos) => pos.tableId)
        );
        // Ids that don't resolve are absent from `foundTables`, so a
        // missing/deleted table is never treated as cross-venue.
        const crossVenueTable = foundTables.find((table) => table.venueId !== floorPlan.venueId);
        if (crossVenueTable) {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                titleForStatus(403),
                "One or more tables do not belong to the floor plan's venue"
              )
            );
        }

        const updatedTables = await floorPlanService.bulkUpdateTablePositions(
          floorPlanId,
          positions
        );
        fastify.reservationEvents.emitFloorPlanChanged(floorPlan.venueId);
        return { data: updatedTables };
      }
    ),
  });

  registerEndpoint(fastify, floorPlanEndpoints.assignTable, {
    docs: { summary: "Assign table to floor plan" },
    // Scoped to the *table* being mutated (:tableId), not the floor plan
    // named in the body — see issue #5008. The body's floorPlanId can
    // legitimately belong to the caller's own venue while :tableId belongs
    // to someone else's; authorizing on the body let a caller re-point
    // another venue's table onto their own floor plan.
    preValidation: requireAuth,
    handler: venueScoped({ venue: tableParamVenue }, async (request, reply, { venueId }) => {
      const table = await floorPlanService.assignTableToFloorPlan(
        request.params.tableId,
        request.body.floorPlanId,
        request.body.shapeMetadata
      );
      if (!table) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", TABLE_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return { data: table };
    }),
  });

  registerEndpoint(fastify, floorPlanEndpoints.removeTable, {
    docs: { summary: "Remove table from floor plan" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: tableParamVenue }, async (request, reply, { venueId }) => {
      const table = await floorPlanService.removeTableFromFloorPlan(request.params.tableId);
      if (!table) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", TABLE_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return { data: table };
    }),
  });

  registerEndpoint(fastify, floorPlanEndpoints.proposal, {
    docs: {
      summary: "Check or apply a floor plan proposal",
      description:
        "Checks table adds, changes and removals against upcoming reservations. With " +
        "`dryRun` nothing is written; otherwise every row is written in one transaction, or none.",
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: floorPlanVenue }, async (request, reply, { venueId }) => {
      // The route's JSON schema drops most constraints; the Zod schema holds them all.
      const body = FloorPlanProposalBodySchema.safeParse(request.body);
      if (!body.success) {
        const issue = body.error.issues[0]!;
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              titleForStatus(400),
              `${issue.path.join(".")}: ${issue.message}`
            )
          );
      }
      const outcome = await floorPlanProposalService.propose(request.params.id, body.data.rows, {
        dryRun: body.data.dryRun ?? false,
      });
      switch (outcome.kind) {
        case "ok":
          if (!body.data.dryRun) fastify.reservationEvents.emitFloorPlanChanged(venueId);
          return { applied: outcome.applied, blocked: outcome.blocked };
        case "not_found":
          return reply.code(404).send(createProblemDetails(404, "Not Found", FLOOR_PLAN_NOT_FOUND));
        case "invalid":
          return reply
            .code(400)
            .send(createProblemDetails(400, titleForStatus(400), outcome.detail));
        case "blocked":
        case "stale":
          return reply.code(409).send({
            ...createProblemDetails(409, titleForStatus(409), PROPOSAL_REFUSED[outcome.kind]),
            code: outcome.kind,
            ...(outcome.kind === "blocked"
              ? { blocked: outcome.blocked }
              : { staleTableIds: outcome.tableIds }),
          });
      }
    }),
  });

  registerEndpoint(fastify, floorPlanEndpoints.delete, {
    docs: {
      summary: "Delete floor plan",
      description:
        "Deletes a floor plan that is not active. A plan whose tables have any " +
        "reservation or hold is archived instead, so booking history keeps its table.",
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: floorPlanVenue }, async (request, reply, { venueId }) => {
      const outcome = await floorPlanService.delete(request.params.id, {
        actorId: request.user?.id ?? "unknown",
        actorName: actorNameOf(request.user),
      });
      if (outcome === "not_found") {
        return reply.code(404).send(createProblemDetails(404, "Not Found", FLOOR_PLAN_NOT_FOUND));
      }
      if (outcome === "active" || outcome === "has_upcoming" || outcome === "in_use") {
        return reply.code(409).send(
          staffFailureProblem({
            status: 409,
            title: titleForStatus(409),
            ...DELETE_REFUSED[outcome],
          })
        );
      }
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      // Closures of its sections were rewritten as closures of their tables.
      fastify.reservationEvents.emitAvailabilityChanged(venueId);
      // "deleted" or "archived": either way the plan is gone for the caller.
      return reply.code(204).send();
    }),
  });
};
