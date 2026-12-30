import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type {
  ApiResponse,
  ClaimSlotAlertRequest,
  ClaimSlotAlertResponse,
  CreateSlotAlertBody,
  SlotAlertResponse,
  SlotAlertStatusView,
} from "@mbe/types";
import {
  claimSlotAlertBodyJsonSchema,
  ClaimSlotAlertRequestSchema,
  createProblemDetails,
  CreateSlotAlertBodySchema,
  createSlotAlertBodyJsonSchema,
  slotAlertEndpoints,
  SlotAlertDeclineRequestSchema,
  SlotAlertStatusQuerySchema,
} from "@mbe/types";
import { validateDateString } from "@mbe/database";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { verifySlotAlertManageToken } from "../services/waitlist-status-token.js";
import { publicVenueScoped } from "./public-venue-scope.js";

const ALERT_NOT_FOUND_DETAIL = "No such slot alert for this venue.";

function readManageToken(request: FastifyRequest, fallback?: string): string | null {
  const auth = request.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  if (fallback && fallback.trim()) return fallback.trim();
  return null;
}

function toStatusView(alert: {
  id: string;
  date: string;
  windowStartMin: number;
  windowEndMin: number;
  partySize: number;
  status: SlotAlertStatusView["status"];
  notifiedAt: Date | null;
  offeredStartTime: Date | null;
  expiresAt: Date | null;
  declinedAt?: Date | null;
  createdAt: Date;
}): SlotAlertStatusView {
  return {
    id: alert.id,
    date: alert.date,
    windowStartMin: alert.windowStartMin,
    windowEndMin: alert.windowEndMin,
    partySize: alert.partySize,
    status: alert.status,
    notifiedAt: alert.notifiedAt ? alert.notifiedAt.toISOString() : null,
    offeredStartTime:
      alert.status === "NOTIFIED" && alert.offeredStartTime
        ? alert.offeredStartTime.toISOString()
        : null,
    expiresAt: alert.expiresAt ? alert.expiresAt.toISOString() : null,
    declinedAt: alert.declinedAt ? alert.declinedAt.toISOString() : null,
    createdAt: alert.createdAt.toISOString(),
  };
}

/**
 * Public (unauthenticated) date-specific slot-alert routes (#12877, #13626).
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

        if (!fastify.notificationPort.smsEnabled && !parsed.data.guestEmail?.trim()) {
          return reply
            .code(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                "An email address is required: we cannot text you yet."
              )
            );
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

        const { alert, deduplicated, manageToken } = result;
        return reply.code(deduplicated ? 200 : 201).send({
          data: {
            id: alert.id,
            date: alert.date,
            windowStartMin: alert.windowStartMin,
            windowEndMin: alert.windowEndMin,
            partySize: alert.partySize,
            status: alert.status,
            createdAt: alert.createdAt.toISOString(),
            ...(!deduplicated && manageToken ? { manageToken } : {}),
          },
        });
      }
    )
  );

  // GET /public/v1/venues/:slug/slot-alerts/status
  registerEndpoint(fastify, slotAlertEndpoints.status, {
    docs: {
      summary: "Read a slot alert's non-PII status using its signed manage token (public)",
      tags: ["Public"],
    },
    preHandler: publicRateLimitHook,
    handler: publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: () => ({ title: "Not Found", detail: ALERT_NOT_FOUND_DETAIL }),
      },
      async (request, reply, { venueId }) => {
        reply.header("Cache-Control", "no-store");
        const notFound = () =>
          reply.code(404).send(createProblemDetails(404, "Not Found", ALERT_NOT_FOUND_DETAIL));

        const parsedQuery = SlotAlertStatusQuerySchema.safeParse(request.query);
        if (!parsedQuery.success) return notFound();

        const token = readManageToken(request, parsedQuery.data.token);
        if (!token) {
          return reply
            .code(403)
            .send(createProblemDetails(403, "Forbidden", "Missing or invalid manage token."));
        }

        const verified = verifySlotAlertManageToken(token, venueId);
        if (!verified.valid) {
          return reply
            .code(403)
            .send(createProblemDetails(403, "Forbidden", "Missing or invalid manage token."));
        }

        const alert = await slotAlertService.getStatusByManageToken(
          venueId,
          verified.alertId,
          token
        );
        if (!alert) return notFound();

        return reply.code(200).send({ data: toStatusView(alert) });
      }
    ),
  });

  // POST /public/v1/venues/:slug/slot-alerts/decline
  registerEndpoint(fastify, slotAlertEndpoints.decline, {
    docs: {
      summary: "Decline an offered slot alert and cascade the freed slot (public)",
      tags: ["Public"],
    },
    preHandler: publicRateLimitHook,
    preValidation: async (request) => {
      const parsed = SlotAlertDeclineRequestSchema.safeParse(request.body ?? {});
      if (request.body === undefined && parsed.success) {
        request.body = parsed.data;
      }
    },
    handler: publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: () => ({ title: "Not Found", detail: ALERT_NOT_FOUND_DETAIL }),
      },
      async (request, reply, { venueId }) => {
        reply.header("Cache-Control", "no-store");
        const parsed = SlotAlertDeclineRequestSchema.safeParse(request.body ?? {});
        if (!parsed.success) {
          return reply
            .code(400)
            .send(createProblemDetails(400, "Bad Request", "Invalid decline payload"));
        }

        const token = readManageToken(request, parsed.data.token);
        if (!token) {
          return reply
            .code(403)
            .send(createProblemDetails(403, "Forbidden", "Missing or invalid manage token."));
        }

        const verified = verifySlotAlertManageToken(token, venueId);
        if (!verified.valid) {
          return reply
            .code(403)
            .send(createProblemDetails(403, "Forbidden", "Missing or invalid manage token."));
        }

        const result = await slotAlertService.declineByManageToken(
          venueId,
          verified.alertId,
          token
        );
        if (!result.ok) {
          if (result.reason === "not_found") {
            return reply
              .code(404)
              .send(createProblemDetails(404, "Not Found", ALERT_NOT_FOUND_DETAIL));
          }
          return reply
            .code(409)
            .send(
              createProblemDetails(409, "Conflict", "This slot alert can no longer be declined.")
            );
        }

        return reply.code(200).send({ data: toStatusView(result.alert) });
      }
    ),
  });

  // DELETE /public/v1/venues/:slug/slot-alerts/cancel
  registerEndpoint(fastify, slotAlertEndpoints.cancel, {
    docs: {
      summary: "Cancel a slot alert using its signed manage token (public)",
      tags: ["Public"],
    },
    preHandler: publicRateLimitHook,
    handler: publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: () => ({ title: "Not Found", detail: ALERT_NOT_FOUND_DETAIL }),
      },
      async (request, reply, { venueId }) => {
        reply.header("Cache-Control", "no-store");
        const parsedQuery = SlotAlertStatusQuerySchema.safeParse(request.query);
        if (!parsedQuery.success) {
          return reply
            .code(404)
            .send(createProblemDetails(404, "Not Found", ALERT_NOT_FOUND_DETAIL));
        }

        const token = readManageToken(request, parsedQuery.data.token);
        if (!token) {
          return reply
            .code(403)
            .send(createProblemDetails(403, "Forbidden", "Missing or invalid manage token."));
        }

        const verified = verifySlotAlertManageToken(token, venueId);
        if (!verified.valid) {
          return reply
            .code(403)
            .send(createProblemDetails(403, "Forbidden", "Missing or invalid manage token."));
        }

        const result = await slotAlertService.cancelByManageToken(venueId, verified.alertId, token);
        if (!result.ok) {
          if (result.reason === "not_found") {
            return reply
              .code(404)
              .send(createProblemDetails(404, "Not Found", ALERT_NOT_FOUND_DETAIL));
          }
          return reply
            .code(409)
            .send(
              createProblemDetails(409, "Conflict", "This slot alert can no longer be cancelled.")
            );
        }

        return reply.code(200).send({ data: toStatusView(result.alert) });
      }
    ),
  });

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
          if (result.reason === "unavailable") {
            return reply
              .code(409)
              .send(
                createProblemDetails(
                  409,
                  "Slot Unavailable",
                  "This table is no longer available under current availability rules."
                )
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
