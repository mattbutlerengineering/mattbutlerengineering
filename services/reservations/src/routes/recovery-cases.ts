import type { FastifyPluginAsync } from "fastify";
import {
  CreateRecoveryCaseBodySchema,
  createProblemDetails,
  recoveryCaseEndpoints,
  RecoveryCaseListQuerySchema,
  UpdateRecoveryCaseBodySchema,
} from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { venueScoped } from "./venue-scope.js";
import { staffFailureProblem } from "./booking-refusal.js";

const CASE_NOT_FOUND = "Recovery case not found";
const RESERVATION_NOT_FOUND = "Reservation not found in this venue";
const ALREADY_CLOSED = "Recovery case is already resolved or dismissed";

/**
 * Staff-facing Remedy Desk routes (#13685). Every route names its venue in the
 * query (`?venueId=`) and runs through `venueScoped({ venue: "query" })` for
 * ADR-020 membership verification (`requireVenueAccess`) and ADR-026 RLS
 * context (`runWithVenueContext`).
 */
export const recoveryCaseRoutes: FastifyPluginAsync = async (fastify) => {
  const { recoveryCaseService } = fastify.services;

  registerEndpoint(fastify, recoveryCaseEndpoints.list, {
    docs: {
      summary: "List a venue's recovery cases, newest first",
      tags: ["Recovery cases"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, _reply, { venueId }) => {
      const query = RecoveryCaseListQuerySchema.parse(request.query);
      return {
        data: await recoveryCaseService.list(venueId, { status: query.status }),
      };
    }),
  });

  registerEndpoint(fastify, recoveryCaseEndpoints.guestNotes, {
    docs: {
      summary: "List recent notes from guests who rated their visit 4 or 5, newest first",
      tags: ["Recovery cases"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (_request, _reply, { venueId }) => ({
      data: await recoveryCaseService.listGuestNotes(venueId),
    })),
  });

  registerEndpoint(fastify, recoveryCaseEndpoints.get, {
    docs: {
      summary: "Get one recovery case with its night-of evidence snapshot",
      tags: ["Recovery cases"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const found = await recoveryCaseService.getById(venueId, request.params.id);
      if (!found) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", CASE_NOT_FOUND));
      }
      return { data: found };
    }),
  });

  registerEndpoint(fastify, recoveryCaseEndpoints.create, {
    docs: {
      summary: "Create a manual recovery case from a pasted complaint",
      tags: ["Recovery cases"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const body = CreateRecoveryCaseBodySchema.parse(request.body);
      const result = await recoveryCaseService.createManual(venueId, body);
      if (!result.ok) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", RESERVATION_NOT_FOUND));
      }
      return reply.code(201).send({ data: result.data });
    }),
  });

  registerEndpoint(fastify, recoveryCaseEndpoints.update, {
    docs: {
      summary: "Update or transition a recovery case",
      tags: ["Recovery cases"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const body = UpdateRecoveryCaseBodySchema.parse(request.body);
      const result = await recoveryCaseService.update(
        venueId,
        request.params.id,
        body,
        request.user?.id ?? null
      );
      if (!result.ok) {
        if (result.reason === "not_found") {
          return reply.code(404).send(createProblemDetails(404, "Not Found", CASE_NOT_FOUND));
        }
        return reply.code(409).send(
          staffFailureProblem({
            status: 409,
            title: "Conflict",
            detail: ALREADY_CLOSED,
            code: "recovery-case-closed",
          })
        );
      }
      return { data: result.data };
    }),
  });
};
