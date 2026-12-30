import type { FastifyPluginAsync } from "fastify";
import {
  CreateClosureV2BodySchema,
  CreateClosuresV2BodySchema,
  ReopenClosureV2BodySchema,
  availabilityConfigEndpoints,
  createProblemDetails,
  DEFAULT_GUEST_NOTICE_LOCALE,
} from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { createHostBrandResolver } from "../config/host-brand.js";
import { forbidTokenChange, isPatRequest } from "../middleware/pat-auth.js";
import { previewClosureNotice } from "../notifications/closure-preview.js";
import { ClosureRefundEnqueueError } from "../services/closure-refund.js";
import { CLOSURE_REFUSAL_COPY, sendAvailabilityRefusal } from "./availability-refusal.js";
import { CLOSURE_FORBIDDEN, closureCaller } from "./closure-caller.js";
import { generateManageToken } from "../services/manage-token.js";
import { venueScoped } from "./venue-scope.js";

/**
 * Closure command routes (ADR-041). Humble adapters: the store decides, these
 * translate its outcomes. Any venue member may call them; Manager vs Host is
 * decided by the store (`mayCloseForV2`), so a Host outside emergency limits gets 403.
 */

const VENUE_FROM_ID = { venue: { from: "params", field: "id" } } as const;
const VENUE_NOT_FOUND = "Venue not found";

const SAMPLE_BOOKING_ID = "c".repeat(25);
const SAMPLE_GUEST_EMAIL = `${"g".repeat(22)}@example.com`;

export const closureRoutes: FastifyPluginAsync = async (fastify) => {
  const { closureCommandService, closureNoticeService } = fastify.services;
  const hostBrandFor = createHostBrandResolver(process.env);

  registerEndpoint(fastify, availabilityConfigEndpoints.closureNoticePreview, {
    docs: {
      summary: "Preview the notice a guest would be sent for a Step 2 outcome",
      operationId: "previewClosureNotice",
      description:
        "Read-only. Renders one booking's email and SMS with the same builders the CLOSURE_NOTICE job sends with, in the venue's name and time zone. The email body is returned as the plain text a guest reads. The guest's own manage link and any open rebooking times are only made when a notice is really sent, so the preview shows neither. The body names the guest it is for; nothing here logs it. Any venue member (a Host's emergency close shows it too).",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId }) => {
      const venue = await fastify.services.venueService.getById(venueId);
      if (!venue) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      const { action, closureDate, startTime, partySize, guestName, message, refund, locale } =
        request.body;
      const brand = hostBrandFor(request.body.originHost ?? null);
      const preview = previewClosureNotice({
        action,
        closureDate,
        startTime,
        partySize,
        guestName,
        locale: locale ?? DEFAULT_GUEST_NOTICE_LOCALE,
        message,
        refund,
        venueName: venue.name,
        timezone: venue.ianaTimezone,
        manageBaseUrl: brand.manageBaseUrl,
        manageToken: generateManageToken(SAMPLE_BOOKING_ID, SAMPLE_GUEST_EMAIL),
        from: brand.fromAddress,
      });
      return { data: preview };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.listClosures, {
    docs: {
      summary: "Outcome counts for every closure",
      operationId: "listClosures",
      description:
        "Sent / Rebooked / Unreachable and refund counts per date exception or block that produced closure outcomes, for the Special dates tab. Includes reopened closures and ended Tonight close-early rules. Any venue member.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (_request, _reply, { venueId }) => ({
      data: await closureNoticeService.summaries(venueId),
    })),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.closureCallList, {
    docs: {
      summary: "Call list for one closure",
      operationId: "closureCallList",
      description:
        "Guests the closure told but without a confirmed delivery or a rebooking: name, party, time and phone. Any venue member (a Host who made the emergency close needs it).",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, _reply, { venueId }) => {
      const entries = await closureNoticeService.callList(venueId, request.params.ruleId);
      return { data: entries.map((e) => ({ ...e, startTime: e.startTime.toISOString() })) };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.retryClosureRefunds, {
    docs: {
      summary: "Retry a closure's refunds",
      operationId: "retryClosureRefunds",
      description:
        "Re-enqueues the refund job for outcomes still `pending` or `failed` through `closureRefunds.retry`; settled outcomes are never touched and the Stripe idempotency keys are unchanged, so a guest is never refunded twice. Covers Tonight close-early rules too (keyed by rule id, even after the rule ended). Manager only.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId, isAdmin }) => {
      const caller = await closureCaller(request, venueId, isAdmin);
      if (!caller.isManager) {
        return reply.code(403).send(createProblemDetails(403, "Forbidden", CLOSURE_FORBIDDEN));
      }
      try {
        const enqueued = await fastify.closureRefunds.retry(venueId, request.params.ruleId);
        return { data: { enqueued } };
      } catch (err) {
        request.log.error({ err, venueId, ruleId: request.params.ruleId }, "refund retry failed");
        const queued = err instanceof ClosureRefundEnqueueError ? err.enqueued : 0;
        return reply
          .code(503)
          .send(
            createProblemDetails(
              503,
              "Service Unavailable",
              `Couldn't queue every refund (${queued} queued before the failure). Retry to finish the rest.`
            )
          );
      }
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.createClosureV2, {
    docs: {
      summary: "Save a V2 date exception or block with Step 2 decisions",
      operationId: "createClosureV2",
      description:
        "Writes a V2 DateException or AvailabilityBlock atomically with ClosureOutcomes (linked via dateExceptionId/availabilityBlockId), cancels/moves, and an inverse.version=2 audit row. Enforces `exception_conflict` and `block_conflict`.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId, isAdmin }) => {
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || key.trim() === "") {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Idempotency-Key header is required"));
      }
      const body = CreateClosureV2BodySchema.parse(request.body);
      const caller = await closureCaller(request, venueId, isAdmin);
      const outcome = await closureCommandService.createV2({
        venueId,
        caller,
        body,
        idempotencyKey: key,
        now: new Date(),
        log: request.log,
      });
      if (outcome.kind !== "saved") {
        return sendAvailabilityRefusal(reply, outcome, CLOSURE_REFUSAL_COPY);
      }
      fastify.reservationEvents.emitAvailabilityChanged(venueId);
      return { data: outcome.result };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.createClosuresV2, {
    docs: {
      summary: "Save several V2 date exceptions or blocks in one transaction",
      operationId: "createClosuresV2",
      description:
        "Commits every V2 closure item in order inside one transaction. Requires an `Idempotency-Key` header. Manager only.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId, isAdmin }) => {
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || key.trim() === "") {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Idempotency-Key header is required"));
      }
      const body = CreateClosuresV2BodySchema.parse(request.body);
      const caller = await closureCaller(request, venueId, isAdmin);
      const outcome = await closureCommandService.createManyV2({
        venueId,
        caller,
        body,
        idempotencyKey: key,
        now: new Date(),
        log: request.log,
      });
      if (outcome.kind !== "saved") {
        return sendAvailabilityRefusal(reply, outcome, CLOSURE_REFUSAL_COPY);
      }
      fastify.reservationEvents.emitAvailabilityChanged(venueId);
      return { data: outcome.result };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.reopenClosureV2, {
    docs: {
      summary: "Reopen a V2 date exception or block",
      operationId: "reopenClosureV2",
      description:
        "Soft-deletes a V2 DateException or AvailabilityBlock (or splits a bounded range around `date`), carrying outcomes by date.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId, isAdmin }) => {
      if (
        isPatRequest(request) &&
        !(await closureCommandService.isTablePause(venueId, request.params.ruleId))
      ) {
        return forbidTokenChange(reply);
      }
      const body = ReopenClosureV2BodySchema.parse(request.body);
      const caller = await closureCaller(request, venueId, isAdmin);
      const outcome = await closureCommandService.reopenV2({
        venueId,
        ruleId: request.params.ruleId,
        caller,
        tellCancelledGuests: body.tellCancelledGuests,
        seen: body.seen,
        date: body.date,
        now: new Date(),
        log: request.log,
      });
      if (outcome.kind === "reopened") {
        fastify.reservationEvents.emitAvailabilityChanged(venueId);
        return { data: outcome.result };
      }
      return sendAvailabilityRefusal(reply, outcome, CLOSURE_REFUSAL_COPY);
    }),
  });
};
