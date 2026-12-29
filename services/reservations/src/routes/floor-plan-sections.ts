import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, floorPlanSectionEndpoints } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { actorNameOf } from "../services/actor-name.js";
import { venueScoped } from "./venue-scope.js";

const SECTION_NOT_FOUND = "Floor plan section not found";
const FLOOR_PLAN_NOT_FOUND = "Floor plan not found";
const TABLES_NOT_FOUND = "Section or table not found in this floor plan";

/**
 * Operator floor-plan section management. Every route names its venue in the
 * query (`?venueId=`) and runs through `venueScoped`, so a non-member gets 403
 * and every service call is confined to that venue; an id that belongs to
 * another venue resolves to 404. v1 authorization is any venue member, as for
 * floor plans. Each route registers from its `floorPlanSectionEndpoints`
 * definition (#9657).
 *
 * `requireAuth` runs in `preValidation` (after `authPlugin`'s `onRequest` hook
 * populates `request.user`) so unauthenticated requests get 401 before Ajv
 * validates the query/body and leaks schema errors or triggers 400s (#13041).
 */
export const floorPlanSectionRoutes: FastifyPluginAsync = async (fastify) => {
  const { floorPlanSectionService } = fastify.services;

  registerEndpoint(fastify, floorPlanSectionEndpoints.list, {
    docs: { summary: "List a venue's floor-plan sections" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, _reply, { venueId }) => ({
      data: await floorPlanSectionService.list(venueId, request.query.floorPlanId),
    })),
  });

  registerEndpoint(fastify, floorPlanSectionEndpoints.create, {
    docs: { summary: "Create a floor-plan section" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const section = await floorPlanSectionService.create(venueId, request.body);
      if (!section) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", FLOOR_PLAN_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return reply.code(201).send({ data: section });
    }),
  });

  registerEndpoint(fastify, floorPlanSectionEndpoints.reorder, {
    docs: {
      summary: "Reorder a floor plan's sections",
      description: "`ids` lists every section to place; its index becomes `displayOrder`.",
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const { floorPlanId, ids } = request.body;
      const sections = await floorPlanSectionService.reorder(venueId, floorPlanId, ids);
      if (!sections) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", SECTION_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return { data: sections };
    }),
  });

  registerEndpoint(fastify, floorPlanSectionEndpoints.update, {
    docs: { summary: "Rename or recolour a floor-plan section" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const section = await floorPlanSectionService.update(
        venueId,
        request.params.sectionId,
        request.body
      );
      if (!section) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", SECTION_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return { data: section };
    }),
  });

  registerEndpoint(fastify, floorPlanSectionEndpoints.delete, {
    docs: { summary: "Delete a floor-plan section (its tables are kept, unassigned)" },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const actor = {
        actorId: request.user?.id ?? "unknown",
        actorName: actorNameOf(request.user),
      };
      if (!(await floorPlanSectionService.delete(venueId, request.params.sectionId, actor))) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", SECTION_NOT_FOUND));
      }
      // A closure of this section was rewritten as a closure of its tables.
      fastify.reservationEvents.emitAvailabilityChanged(venueId);
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return reply.code(204).send();
    }),
  });

  registerEndpoint(fastify, floorPlanSectionEndpoints.assignTables, {
    docs: {
      summary: "Set the tables that belong to a section",
      description:
        "`tableIds` becomes the section's exact membership; other tables leave it. " +
        "Every table must belong to the section's floor plan.",
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const tables = await floorPlanSectionService.assignTables(
        venueId,
        request.params.sectionId,
        request.body.tableIds
      );
      if (!tables) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", TABLES_NOT_FOUND));
      }
      fastify.reservationEvents.emitFloorPlanChanged(venueId);
      return { data: tables };
    }),
  });
};
