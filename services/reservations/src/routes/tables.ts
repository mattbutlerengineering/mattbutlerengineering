import type { FastifyPluginAsync } from "fastify";
import { AppError, createProblemDetails, tableEndpoints, titleForStatus } from "@mbe/types";
import { requireAuth, requireVenueAccess } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { parsePaginationQuery } from "@mbe/database";
import { TableTransitionError, TableConcurrentUpdateError } from "../services/table.js";
import { stepBackOffer, stepTableBack } from "../services/table-step-back.js";
import type { StaffRefusalCode } from "../services/booking-refusal.js";
import { staffActor } from "../services/reservation-events.js";
import { bodyVenueId, inNamedVenueContext, queryVenueId } from "./named-venue.js";
import { venueScoped } from "./venue-scope.js";

/** 404 `detail` for a table addressed by `:id`. */
const TABLE_NOT_FOUND = "Table not found";

/**
 * The venue owning the table addressed by `:id`: by-id actions are scoped to
 * it, and an unknown or unassigned table is a 403 for non-admins (never
 * leaking existence) and a 404 for admins. No `load`: each handler's own
 * service call is the read, and its thrown 404 keeps the route's bytes.
 */
const tableVenue = {
  venue: {
    entity: "table",
    key: (request: { params: { id: string } }) => request.params.id,
    notFound: TABLE_NOT_FOUND,
  },
} as const;

function isNameTaken(error: unknown): boolean {
  return error instanceof Error && error.message.includes("Unique constraint");
}

function tableNameTaken(status: 400 | 409): AppError {
  const code: StaffRefusalCode = "table-name-taken";
  return new AppError(code, status, "A table with this name already exists");
}

/** The 404 the table routes throw for a missing row (the error handler adds `instance`). */
function tableNotFound(): Error {
  const error = new Error(TABLE_NOT_FOUND) as Error & { statusCode?: number };
  error.statusCode = 404;
  return error;
}

/**
 * Table routes. Each registers from its `tableEndpoints` definition (#9657),
 * which declares the request schemas, the success response and the error statuses.
 */
export const tableRoutes: FastifyPluginAsync = async (fastify) => {
  // Resolve domain services from the buildApp seam (issue #3357) rather than
  // importing the sibling singleton directly — tests inject fakes via
  // buildApp({ services }).
  const { tableService, floorPlanService, floorPlanSectionService } = fastify.services;

  registerEndpoint(fastify, tableEndpoints.list, {
    docs: {
      summary: "List all tables",
      operationId: "listTables",
      description:
        "Retrieve a paginated list of all tables. Optionally filter to only active tables.",
      tags: ["Tables"],
    },
    preValidation: requireAuth,
    preHandler: requireVenueAccess(fastify.venueMembershipLookup, queryVenueId),
    handler: async (request) => {
      const { page, limit } = parsePaginationQuery(request.query);
      const activeOnly = request.query.activeOnly === "true";
      return inNamedVenueContext(request.query.venueId, () =>
        tableService.list(page, limit, activeOnly, request.query.venueId)
      );
    },
  });

  registerEndpoint(fastify, tableEndpoints.get, {
    docs: {
      summary: "Get table by ID",
      operationId: "getTableById",
      description: "Retrieve a single table by its unique identifier.",
      tags: ["Tables"],
    },
    preValidation: requireAuth,
    handler: venueScoped(tableVenue, async (request) => {
      const table = await tableService.getById(request.params.id);
      if (!table) throw tableNotFound();
      return { data: table };
    }),
  });

  registerEndpoint(fastify, tableEndpoints.create, {
    docs: {
      summary: "Create a new table",
      operationId: "createTable",
      description: "Create a new table. Requires authentication.",
      tags: ["Tables"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    preHandler: requireVenueAccess(fastify.venueMembershipLookup, bodyVenueId),
    handler: async (request, reply) =>
      inNamedVenueContext(request.body.venueId, async () => {
        // `floorPlanId` is written as a raw foreign key, which Postgres checks
        // without RLS, so it must be proved to belong to the body's venue first
        // (#9713). Under RLS a foreign plan reads back as null: reject that too.
        const { floorPlanId, venueId } = request.body;
        if (floorPlanId) {
          const floorPlan = await floorPlanService.getById(floorPlanId);
          if (!floorPlan || floorPlan.venueId !== (venueId ?? null)) {
            return reply
              .code(403)
              .send(
                createProblemDetails(
                  403,
                  titleForStatus(403),
                  "The requested floor plan does not belong to this venue"
                )
              );
          }
        }
        try {
          const table = await tableService.create(request.body);
          if (venueId) fastify.reservationEvents.emitFloorPlanChanged(venueId);
          return reply.code(201).send({ data: table });
        } catch (error) {
          throw isNameTaken(error) ? tableNameTaken(400) : error;
        }
      }),
  });

  registerEndpoint(fastify, tableEndpoints.update, {
    docs: {
      summary: "Update a table",
      operationId: "updateTable",
      description:
        "Update an existing table. Only provided fields will be updated. Requires authentication.",
      tags: ["Tables"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(tableVenue, async (request, reply, { venueId }) => {
      const { floorPlanId, sectionId } = request.body;

      // ADR-026 §3.3 item 5 / #5369 PR 7: the floor-plan reassignment
      // pre-check runs INSIDE the table's venue context (venueScoped), the way
      // `floor-plans.ts`'s `/tables/positions` route does, so both reads
      // succeed under FORCE instead of silently skipping this check.
      // One read of the table serves both guards below.
      const current =
        floorPlanId || sectionId ? await tableService.getById(request.params.id) : null;

      if (floorPlanId) {
        // Venue scope only proves the caller belongs to the TABLE's own venue.
        // `floorPlanId` is a client-supplied id that the update connects with
        // no venue awareness of its own, so a member of the table's venue could
        // otherwise re-point it onto ANOTHER venue's floor plan. Same bug class
        // as #5008 (/tables/:tableId/assign) and #5042 (/tables/positions) in
        // floor-plans.ts. Checked here rather than in the DB layer because
        // `Table` has no compound floorPlanId/venueId constraint, and ADR-026's
        // RLS does not apply to the app's own role.
        const floorPlan = await floorPlanService.getById(floorPlanId);
        // A missing table or floor plan is not a cross-venue reassignment —
        // fall through so the update below surfaces the existing 404. Note
        // (matching `floor-plans.ts`'s `/tables/positions` route): inside the
        // table's own venue context, a GENUINELY cross-venue `floorPlanId`
        // becomes invisible here under RLS rather than "found, wrong venue" —
        // `floorPlan` resolves `null`, this 403 never fires, and the attempt
        // still fails, but as the 404 below (from `tableService.update`'s own
        // nested `connect`) instead.
        if (current && floorPlan && floorPlan.venueId !== current.venueId) {
          return reply
            .code(403)
            .send(
              createProblemDetails(
                403,
                titleForStatus(403),
                "The requested floor plan does not belong to this table's venue"
              )
            );
        }
      }

      // `sectionId` is client-supplied and the update connects it with no venue
      // awareness of its own, so it must be one of the sections of the floor plan the
      // table ends up on: the body's `floorPlanId` when sent, else its current plan. A
      // table with no plan has no valid section. Another plan's or venue's section is
      // indistinguishable from a missing one: 404.
      if (sectionId && current?.venueId) {
        const targetPlanId = floorPlanId !== undefined ? floorPlanId : current.floorPlanId;
        const sections = targetPlanId
          ? await floorPlanSectionService.list(current.venueId, targetPlanId)
          : [];
        if (!sections.some((section) => section.id === sectionId)) {
          return reply
            .code(404)
            .send(
              createProblemDetails(
                404,
                titleForStatus(404),
                "Floor plan section not found on this table's floor plan"
              )
            );
        }
      }

      const table = await tableService
        .update(request.params.id, request.body)
        .catch((error: unknown) => {
          throw isNameTaken(error) ? tableNameTaken(409) : error;
        });
      if (!table) throw tableNotFound();
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return { data: table };
    }),
  });

  registerEndpoint(fastify, tableEndpoints.updateStatus, {
    docs: {
      summary: "Update table status",
      operationId: "updateTableStatus",
      description:
        "Update the operational status of a table (AVAILABLE, OCCUPIED, DIRTY, READY). Requires authentication.",
      tags: ["Tables"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(tableVenue, async (request) => {
      try {
        const { status, reservationId, stepBack: isStepBack } = request.body;
        if (isStepBack) {
          const putBack = await stepTableBack(
            request.params.id,
            status,
            request.user?.id,
            request.actedVia
          );
          if (!putBack) throw tableNotFound();
          fastify.reservationEvents.emitTableUpdated(putBack);
          return { data: putBack };
        }
        const table = await tableService.updateStatus(
          request.params.id,
          status,
          request.user?.id,
          request.actedVia,
          ...(reservationId ? [reservationId] : [])
        );
        if (!table) throw tableNotFound();
        fastify.reservationEvents.emitTableUpdated(table);
        // Clearing the table is how staff say the party has left (#14274).
        const undo =
          status === "DIRTY"
            ? await fastify.departedParties.tableCleared(
                request.params.id,
                staffActor(request.user?.id, request.actedVia)
              )
            : null;
        const stepBack = undo ? null : await stepBackOffer(request.params.id);
        return { data: table, ...(undo && { undo }), ...(stepBack && { stepBack }) };
      } catch (err) {
        if (err instanceof TableTransitionError || err instanceof TableConcurrentUpdateError) {
          const code: StaffRefusalCode = "table-changed";
          throw new AppError(code, 409, err.message);
        }
        throw err;
      }
    }),
  });

  registerEndpoint(fastify, tableEndpoints.delete, {
    docs: {
      summary: "Delete a table",
      operationId: "deleteTable",
      description:
        "Delete a table. This will fail if the table has reservations. Requires authentication.",
      tags: ["Tables"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(tableVenue, async (request, reply, { venueId }) => {
      const deleted = await tableService.delete(request.params.id);
      if (!deleted) throw tableNotFound();
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return reply.code(204).send();
    }),
  });
};
