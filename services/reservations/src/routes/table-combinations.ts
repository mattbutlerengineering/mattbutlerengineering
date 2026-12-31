import type { FastifyPluginAsync } from "fastify";
import {
  createProblemDetails,
  CreateTableCombinationRequestSchema,
  tableCombinationEndpoints,
  UpdateTableCombinationRequestSchema,
} from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { venueScoped } from "./venue-scope.js";
import type { TableCombinationWriteError } from "../services/table-combination.js";
import { staffFailureProblem } from "./booking-refusal.js";

const COMBINATION_NOT_FOUND = "Table combination not found";
const TABLES_NOT_FOUND = "One or more tables were not found in this venue";
const NEW_TABLES_UNAVAILABLE =
  "One or more of these tables are switched off. Switch them on, or pick other tables.";
const TABLES_UNAVAILABLE =
  "One or more of its tables are deleted, switched off or not on the active floor plan. " +
  "Put them back, or create a new combination.";
const DUPLICATE_NAME = "A table combination with this name already exists";
const TOO_FEW_TABLES = "At least two distinct tables are required";
const INVALID_SEATS = "minSeats must be at least 1 and no greater than maxSeats";
const HAS_UPCOMING_BOOKINGS =
  "Cannot modify or delete a table combination with upcoming reservations or active holds. " +
  "Cancel those reservations, or wait a few minutes for holds to expire, then try again.";

function mapWriteError(error: TableCombinationWriteError) {
  switch (error) {
    case "too_few_tables":
      return {
        status: 400 as const,
        body: staffFailureProblem({
          status: 400,
          title: "Bad Request",
          detail: TOO_FEW_TABLES,
          code: "combination-too-few-tables",
        }),
      };
    case "invalid_seats":
      return {
        status: 400 as const,
        body: staffFailureProblem({
          status: 400,
          title: "Bad Request",
          detail: INVALID_SEATS,
          code: "combination-seats-invalid",
        }),
      };
    case "tables_not_found":
      return {
        status: 404 as const,
        body: createProblemDetails(404, "Not Found", TABLES_NOT_FOUND),
      };
    case "tables_unavailable":
      return {
        status: 409 as const,
        body: staffFailureProblem({
          status: 409,
          title: "Conflict",
          detail: TABLES_UNAVAILABLE,
          code: "combination-tables-unavailable",
        }),
      };
    case "new_tables_unavailable":
      return {
        status: 409 as const,
        body: staffFailureProblem({
          status: 409,
          title: "Conflict",
          detail: NEW_TABLES_UNAVAILABLE,
          code: "combination-new-tables-unavailable",
        }),
      };
    case "not_found":
      return {
        status: 404 as const,
        body: createProblemDetails(404, "Not Found", COMBINATION_NOT_FOUND),
      };
    case "duplicate_name":
      return {
        status: 409 as const,
        body: staffFailureProblem({
          status: 409,
          title: "Conflict",
          detail: DUPLICATE_NAME,
          code: "combination-name-taken",
        }),
      };
    case "has_upcoming_bookings":
      return {
        status: 409 as const,
        body: staffFailureProblem({
          status: 409,
          title: "Conflict",
          detail: HAS_UPCOMING_BOOKINGS,
          code: "combination-has-upcoming",
        }),
      };
  }
}

export const tableCombinationRoutes: FastifyPluginAsync = async (fastify) => {
  const { tableCombinationService } = fastify.services;

  registerEndpoint(fastify, tableCombinationEndpoints.list, {
    docs: { summary: "List a venue's joinable table combinations" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (_request, _reply, { venueId }) => ({
      data: await tableCombinationService.list(venueId),
    })),
  });

  registerEndpoint(fastify, tableCombinationEndpoints.create, {
    docs: { summary: "Create a joinable table combination" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const body = CreateTableCombinationRequestSchema.parse(request.body);
      const result = await tableCombinationService.create(venueId, body);
      if (!result.ok) {
        const mapped = mapWriteError(result.error);
        return reply.code(mapped.status).send(mapped.body);
      }
      return reply.code(201).send({ data: result.combination });
    }),
  });

  registerEndpoint(fastify, tableCombinationEndpoints.update, {
    docs: { summary: "Update a joinable table combination" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const body = UpdateTableCombinationRequestSchema.parse(request.body);
      const result = await tableCombinationService.update(
        venueId,
        request.params.combinationId,
        body
      );
      if (!result.ok) {
        const mapped = mapWriteError(result.error);
        return reply.code(mapped.status).send(mapped.body);
      }
      return { data: result.combination };
    }),
  });

  registerEndpoint(fastify, tableCombinationEndpoints.delete, {
    docs: { summary: "Delete a joinable table combination" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const result = await tableCombinationService.delete(venueId, request.params.combinationId);
      if (!result.ok) {
        if (result.error === "has_upcoming_bookings") {
          return reply.code(409).send(
            staffFailureProblem({
              status: 409,
              title: "Conflict",
              detail: HAS_UPCOMING_BOOKINGS,
              code: "combination-has-upcoming",
            })
          );
        }
        return reply.code(404).send(createProblemDetails(404, "Not Found", COMBINATION_NOT_FOUND));
      }
      return reply.code(204).send();
    }),
  });
};
