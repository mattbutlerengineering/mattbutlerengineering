import type { FastifyPluginAsync } from "fastify";
import {
  AVAILABILITY_DAYS_MAX_RANGE,
  ClosureImpactV2BodySchema,
  PreviewAvailabilityV2BodySchema,
  PutAvailabilityConfigV2BodySchema,
  availabilityConfigEndpoints,
  createProblemDetails,
  type AvailabilityConfigProblem,
} from "@mbe/types";
import { SCOPE_HORIZON_DAYS, addDays } from "@mbe/availability";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { actorNameOf } from "../services/actor-name.js";
import { CONFIG_REFUSAL_COPY, sendAvailabilityRefusal } from "./availability-refusal.js";
import { CLOSURE_FORBIDDEN, closureCaller } from "./closure-caller.js";
import { venueScoped } from "./venue-scope.js";

/**
 * Availability config API (docs/features/venue-availability/architecture.md
 * § Reservations HTTP). Humble adapters: the store decides, these translate
 * its outcomes to HTTP. Reads need venue membership; the write needs Manager.
 */

const VENUE_NOT_FOUND = "Venue not found";

/** How far ahead a day trace may look. */
const TRACE_MAX_DAYS_AHEAD = 366;

/** The venue is the path's `:id`, as on the other `/api/v1/venues/:id/*` routes. */
const VENUE_FROM_ID = { venue: { from: "params", field: "id" } } as const;

function configProblem(
  status: 409 | 422 | 503,
  title: string,
  detail: string,
  extension: Omit<AvailabilityConfigProblem, "type" | "title" | "status" | "detail">
): AvailabilityConfigProblem {
  return { type: "about:blank", title, status, detail, ...extension };
}

export const availabilityConfigRoutes: FastifyPluginAsync = async (fastify) => {
  const { availabilityConfigService, closureImpactService, closureCommandService } =
    fastify.services;

  registerEndpoint(fastify, availabilityConfigEndpoints.getConfig, {
    docs: {
      summary: "Get a venue's availability config",
      operationId: "getAvailabilityConfig",
      description:
        "Schedules, services, assignments and date rules, with the version a save must send back. A venue with no rows yet is served its config derived from the legacy operating hours (`source: legacy`).",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (_request, reply, { venueId }) => {
      const state = await availabilityConfigService.get(venueId, new Date());
      if (!state) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: state };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.putConfig, {
    docs: {
      summary: "Save availability config changes",
      operationId: "putAvailabilityConfig",
      description:
        "Applies row upserts and removals with an `expectedVersion` compare-and-set. Requires a Manager (owner or manager) membership, or the admin role.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      { ...VENUE_FROM_ID, access: "manager" },
      async (request, reply, { venueId }) => {
        const outcome = await availabilityConfigService.save({
          venueId,
          actorId: request.user?.id ?? "unknown",
          actorName: actorNameOf(request.user),
          actedVia: request.actedVia,
          body: request.body,
          now: new Date(),
        });
        if (outcome.kind !== "saved")
          return sendAvailabilityRefusal(reply, outcome, CONFIG_REFUSAL_COPY);
        return { data: { version: outcome.version, changeId: outcome.changeId } };
      }
    ),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.previewAvailability, {
    docs: {
      summary: "Preview an unsaved availability draft",
      operationId: "previewAvailability",
      description:
        "What the draft changes for guests over 30 days from `focusDate`, how the focus date resolves, and the future bookings in `scope` it would strand (a page of 50 from `strandedOffset`). Read-only and safe to retry; answers 503 `preview-timeout` after 5 seconds. Requires a Manager (owner or manager) membership, or the admin role.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      { ...VENUE_FROM_ID, access: "manager" },
      async (request, reply, { venueId }) => {
        const outcome = await availabilityConfigService.preview({
          venueId,
          body: request.body,
          now: new Date(),
        });
        if (outcome.kind !== "ok")
          return sendAvailabilityRefusal(reply, outcome, CONFIG_REFUSAL_COPY);
        return { data: outcome.result };
      }
    ),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.listDays, {
    docs: {
      summary: "List resolved availability days",
      operationId: "listAvailabilityDays",
      description: `One calendar summary (label, closure bands, service count) per service date from \`from\` to \`to\` inclusive, at most ${AVAILABILITY_DAYS_MAX_RANGE} days.`,
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId }) => {
      const { from, to } = request.query;
      if (to < from || addDays(from, AVAILABILITY_DAYS_MAX_RANGE - 1) < to) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `\`to\` must be on or after \`from\`, at most ${AVAILABILITY_DAYS_MAX_RANGE} days in all.`
            )
          );
      }
      const days = await availabilityConfigService.listDays(venueId, from, to, new Date());
      if (!days) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: days };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.traceDay, {
    docs: {
      summary: "Trace one day's bookable times",
      operationId: "traceAvailabilityDay",
      description: `Every candidate time the venue's services produce on \`date\` for the party, as the guest listing sees them, with the first rule that removed each one (a stable code plus the rule's facts) and the day's "Why this day" layers. Works for any date up to ${TRACE_MAX_DAYS_AHEAD} days ahead; a past date is traced against today's rules (\`basis: current_rules_past_date\`). Read-only.`,
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId }) => {
      const { date, partySize } = request.query;
      const now = new Date();
      // The venue's own date is unknown until it loads; UTC today is within a day of it.
      if (addDays(now.toISOString().slice(0, 10), TRACE_MAX_DAYS_AHEAD) < date) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `\`date\` can be at most ${TRACE_MAX_DAYS_AHEAD} days ahead.`
            )
          );
      }
      const trace = await availabilityConfigService.traceDay(venueId, date, partySize, now);
      if (!trace) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: trace };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.walkRequest, {
    docs: {
      summary: "Walk one request through the availability pipeline",
      operationId: "walkAvailabilityRequest",
      description: `One request (\`date\`, venue-local \`time\` as HH:mm, party and channel) run through the eight gates of ADR-037: the outcome, the one reason code of a refusal, and a record per gate of what was checked and the setting that decided it. The booking window binds the online channel; the phone channel skips it and the seating grid (ADR-038). Works for any date up to ${TRACE_MAX_DAYS_AHEAD} days ahead. Read-only.`,
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId }) => {
      const now = new Date();
      if (addDays(now.toISOString().slice(0, 10), TRACE_MAX_DAYS_AHEAD) < request.query.date) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `\`date\` can be at most ${TRACE_MAX_DAYS_AHEAD} days ahead.`
            )
          );
      }
      const outcome = await availabilityConfigService.walkRequest(venueId, request.query, now);
      if (outcome.kind === "venue_not_found") {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      if (outcome.kind === "nonexistent_time") {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              "`time` does not exist on the venue's clock that day (the clocks skip it)."
            )
          );
      }
      return { data: outcome.result };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.closureImpact, {
    docs: {
      summary: "Preview which bookings a closure would affect",
      operationId: "getClosureImpact",
      description:
        "Read-only. Future bookings a draft date rule (closure, special hours or Tonight change) would leave without service, grouped by service date and kind, with covers, held deposits and a runs-into-closure flag. Requires a Manager (owner or manager) membership or the admin role; a Host may preview only the emergency whole-venue close for tonight, when the venue grants it.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId, isAdmin }) => {
      const caller = await closureCaller(request, venueId, isAdmin);
      const now = new Date();
      const allowed = await closureCommandService.mayClose(
        venueId,
        caller.isManager,
        request.body.rule,
        now
      );
      if (allowed === null) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      // A series edit's replaced rows are a Manager's change, as in the closure command.
      if (!allowed || (request.body.alongside && !caller.isManager)) {
        return reply.code(403).send(createProblemDetails(403, "Forbidden", CLOSURE_FORBIDDEN));
      }
      const outcome = await closureImpactService.impact(
        venueId,
        request.body.rule,
        now,
        undefined,
        request.body.alongside
      );
      switch (outcome.kind) {
        case "not_found":
          return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
        case "too_long":
          return reply
            .code(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                `A closure's dates can span at most ${SCOPE_HORIZON_DAYS} days; use "until I reopen" for an open end.`
              )
            );
        case "invalid":
          return reply.code(422).send(
            configProblem(422, "Unprocessable Entity", "The closure is not valid.", {
              code: "invalid-config",
              issues: outcome.issues,
            })
          );
        case "ok":
          return { data: outcome.impact };
      }
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.check, {
    docs: {
      summary: "Check a staff booking against availability",
      operationId: "checkAvailability",
      description:
        "The booking gate's verdict on a phone booking (`ok`, `soft` with the limits and a message, or `hard` with the reason and a message), for the staff form. Read-only; the booking write still passes the gate, where a `soft` limit yields to `override.reason` and a `hard` one never does.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, _reply, { venueId }) => ({
      data: await availabilityConfigService.check(venueId, request.body, new Date()),
    })),
  });

  // ── ADR-041 V2 endpoints (Stage 4, #12838) ─────────────────────────────────

  registerEndpoint(fastify, availabilityConfigEndpoints.getConfigV2, {
    docs: {
      summary: "Get a venue's V2 folded availability config",
      operationId: "getAvailabilityConfigV2",
      description:
        "Weekly schedules, per-weekday services, date exceptions and availability blocks, with the version a save must send back.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (_request, reply, { venueId }) => {
      const state = await availabilityConfigService.getV2(venueId, new Date());
      if (!state) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: state };
    }),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.putConfigV2, {
    docs: {
      summary: "Save V2 availability config changes",
      operationId: "putAvailabilityConfigV2",
      description:
        "Applies V2 row upserts and removals with an `expectedVersion` compare-and-set, enforcing laminar date exceptions (`exception_conflict`) and non-overlapping same-target blocks (`block_conflict`). Manager only.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      { ...VENUE_FROM_ID, access: "manager" },
      async (request, reply, { venueId }) => {
        const body = PutAvailabilityConfigV2BodySchema.parse(request.body);
        const outcome = await availabilityConfigService.saveV2({
          venueId,
          actorId: request.user?.id ?? "unknown",
          actorName: actorNameOf(request.user),
          actedVia: request.actedVia,
          body,
          now: new Date(),
        });
        if (outcome.kind !== "saved") {
          return sendAvailabilityRefusal(reply, outcome, CONFIG_REFUSAL_COPY);
        }
        return { data: { version: outcome.version, changeId: outcome.changeId } };
      }
    ),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.previewAvailabilityV2, {
    docs: {
      summary: "Preview an unsaved V2 availability draft",
      operationId: "previewAvailabilityV2",
      description:
        "Read-only preview of a V2 draft over 30 days from `focusDate`, returning added/removed times, the focus day summary, and stranded bookings. Manager only.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      { ...VENUE_FROM_ID, access: "manager" },
      async (request, reply, { venueId }) => {
        const body = PreviewAvailabilityV2BodySchema.parse(request.body);
        const outcome = await availabilityConfigService.previewV2({
          venueId,
          body,
          now: new Date(),
        });
        if (outcome.kind !== "ok") {
          return sendAvailabilityRefusal(reply, outcome, CONFIG_REFUSAL_COPY);
        }
        return { data: outcome.result };
      }
    ),
  });

  registerEndpoint(fastify, availabilityConfigEndpoints.closureImpactV2, {
    docs: {
      summary: "Preview which bookings a V2 date exception or block would affect",
      operationId: "getClosureImpactV2",
      description:
        "Read-only impact preview for a draft V2 DateException or AvailabilityBlock, returning `422 invalid-config` on `exception_conflict` / `block_conflict`.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId, isAdmin }) => {
      const body = ClosureImpactV2BodySchema.parse(request.body);
      const caller = await closureCaller(request, venueId, isAdmin);
      const now = new Date();
      const allowed = await closureCommandService.mayCloseV2(
        venueId,
        caller.isManager,
        body.target,
        now
      );
      if (allowed === null) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      if (!allowed || (body.alongside && !caller.isManager)) {
        return reply.code(403).send(createProblemDetails(403, "Forbidden", CLOSURE_FORBIDDEN));
      }
      const outcome = await closureImpactService.impactV2(
        venueId,
        body.target,
        now,
        undefined,
        body.alongside
      );
      switch (outcome.kind) {
        case "not_found":
          return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
        case "too_long":
          return reply
            .code(400)
            .send(
              createProblemDetails(
                400,
                "Bad Request",
                `A closure's dates can span at most ${SCOPE_HORIZON_DAYS} days; use "until I reopen" for an open end.`
              )
            );
        case "invalid":
          return reply.code(422).send(
            configProblem(422, "Unprocessable Entity", "The closure is not valid.", {
              code: "invalid-config",
              issues: outcome.issues,
            })
          );
        case "ok":
          return { data: outcome.impact };
      }
    }),
  });
};
