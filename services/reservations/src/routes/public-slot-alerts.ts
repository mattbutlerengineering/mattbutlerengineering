import type { FastifyPluginAsync } from "fastify";
import type {
  ApiResponse,
  ClaimSlotAlertRequest,
  ClaimSlotAlertResponse,
  CreateSlotAlertBody,
  SlotAlertResponse,
} from "@mbe/types";
import {
  claimSlotAlertBodyJsonSchema,
  ClaimSlotAlertRequestSchema,
  createProblemDetails,
  CreateSlotAlertBodySchema,
  createSlotAlertBodyJsonSchema,
} from "@mbe/types";
import { validateDateString } from "@mbe/database";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";

/**
 * Public (unauthenticated) date-specific slot-alert routes (#12877).
 * Every route resolves its venue from `:slug` via `publicVenueScoped` (ADR-026)
 * and is protected by `publicRateLimitHook`.
 */
export const publicSlotAlertRoutes: FastifyPluginAsync = async (fastify) => {
  const { slotAlertService } = fastify.services;

  // POST /public/v1/venues/:slug/slot-alerts
  fastify.post<{
    Params: { slug: string };
    Body: CreateSlotAlertBody;
    Reply: ApiResponse<SlotAlertResponse> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/slot-alerts",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Subscribe to a date-specific cancellation alert (public)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: createSlotAlertBodyJsonSchema,
      },
    },
    publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (request, reply, { venueId }) => {
        const parsed = CreateSlotAlertBodySchema.safeParse(request.body);
        if (!parsed.success) {
          const message = parsed.error.issues[0]?.message ?? "Invalid slot alert payload";
          return reply.code(400).send(createProblemDetails(400, "Bad Request", message));
        }

        const dateResult = validateDateString(parsed.data.date);
        if (!dateResult.valid) {
          return reply.code(400).send(createProblemDetails(400, "Bad Request", dateResult.error));
        }

        const result = await slotAlertService.createAlert(venueId, parsed.data);
        if (!result.ok) {
          if (result.reason === "past_date") {
            return reply
              .code(400)
              .send(
                createProblemDetails(
                  400,
                  "Invalid Date",
                  "Cannot create a table alert for a past date."
                )
              );
          }
          return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found."));
        }

        const { alert, deduplicated } = result;
        return reply.code(deduplicated ? 200 : 201).send({
          data: {
            id: alert.id,
            date: alert.date,
            windowStartMin: alert.windowStartMin,
            windowEndMin: alert.windowEndMin,
            partySize: alert.partySize,
            status: alert.status,
            createdAt: alert.createdAt.toISOString(),
          },
        });
      }
    )
  );

  // POST /public/v1/venues/:slug/slot-alerts/claim
  // Token travels in the JSON body (never the URL path) and responses carry no guest PII
  // plus `Cache-Control: no-store`, mirroring `POST /:slug/time-waitlist/claim`.
  fastify.post<{
    Params: { slug: string };
    Body: ClaimSlotAlertRequest;
    Reply: ApiResponse<ClaimSlotAlertResponse> | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/slot-alerts/claim",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Validate a cancellation backfill claim token and return its pre-held slot",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: claimSlotAlertBodyJsonSchema,
      },
    },
    publicVenueScoped(
      { slug: (request) => request.params.slug },
      async (request, reply, { venueId }) => {
        reply.header("Cache-Control", "no-store");

        const parsed = ClaimSlotAlertRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "Invalid claim token payload"));
        }

        const result = await slotAlertService.claimByToken(venueId, parsed.data.claimToken);

        if (!result.ok) {
          if (result.reason === "not_found") {
            return reply
              .code(404)
              .send(createProblemDetails(404, "Not Found", "Slot alert claim link not found."));
          }
          if (result.reason === "already_claimed") {
            return reply
              .code(409)
              .send(
                createProblemDetails(409, "Already Claimed", "This table has already been claimed.")
              );
          }
          return reply
            .code(410)
            .send(
              createProblemDetails(
                410,
                "Claim Expired",
                "This claim link has expired and the table hold was released."
              )
            );
        }

        return reply.send({
          data: {
            alertId: result.alert.id,
            date: result.alert.date,
            partySize: result.alert.partySize,
            expiresAt: result.hold.expiresAt,
            hold: result.hold,
            sessionId: result.hold.sessionId,
          },
        });
      }
    )
  );
};
