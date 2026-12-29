import type { FastifyPluginAsync } from "fastify";
import {
  AVAILABILITY_DAYS_MAX_RANGE,
  ClosureImpactV2BodySchema,
  PreviewAvailabilityV2BodySchema,
  PutAvailabilityConfigV2BodySchema,
  StayQuerySchema,
  availabilityConfigEndpoints,
  createProblemDetails,
  isRealServiceDate,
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
 * Availability config API (ADR-041). Humble adapters: the store decides, these
 * translate its outcomes to HTTP. Reads need venue membership; writes need Manager.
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
      if (!isRealServiceDate(from) || !isRealServiceDate(to)) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              "`from` and `to` must be real dates, YYYY-MM-DD."
            )
          );
      }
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
      if (!isRealServiceDate(date)) {
        return reply
          .code(400)
          .send(
            createProblemDetails(400, "Bad Request", "`date` must be a real date, YYYY-MM-DD.")
          );
      }
      const now = new Date();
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
      const query = request.query;
      if (!isRealServiceDate(query.date)) {
        return reply
          .code(400)
          .send(
            createProblemDetails(400, "Bad Request", "`date` must be a real date, YYYY-MM-DD.")
          );
      }
      const now = new Date();
      if (addDays(now.toISOString().slice(0, 10), TRACE_MAX_DAYS_AHEAD) < query.date) {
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
      const outcome = await availabilityConfigService.walkRequest(venueId, query, now);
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

  registerEndpoint(fastify, availabilityConfigEndpoints.stay, {
    docs: {
      summary: "Get how long a booking lasts",
      operationId: "getBookingStay",
      description:
        "Minutes a party starting at this time keeps its table: the turn times of the service it falls in, else the venue's.",
      tags: ["Availability"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(VENUE_FROM_ID, async (request, reply, { venueId }) => {
      const query = StayQuerySchema.parse(request.query);
      const stay = await availabilityConfigService.stay(venueId, query, new Date());
      if (!stay) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: stay };
    }),
  });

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
        fastify.reservationEvents.emitAvailabilityChanged(venueId);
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
