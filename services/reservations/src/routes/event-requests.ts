import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { createProblemDetails } from "@mbe/types";
import {
  EVENT_REQUEST_STATUSES,
  EventProposalBodySchema,
  EventRequestBodySchema,
} from "@mbe/types/schemas";
import type { EventRequestStatus } from "@mbe/types/schemas";
import type { ListEventRequestsOptions } from "../services/event-request.js";
import { requireAuth } from "@mbe/auth/fastify";
import { venueScoped } from "./venue-scope.js";
import { venueLocalDateString } from "../services/slot-rules.js";
import { proposalEmail, trySendEmail } from "../notifications/big-table-emails.js";

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

function integerParam(raw: unknown, fallback: number, min: number, max: number): number | null {
  if (raw === undefined) return fallback;
  const value = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/** Null when any parameter is malformed. */
function parseListQuery(query: Record<string, unknown>): ListEventRequestsOptions | null {
  const page = integerParam(query.page, 1, 1, Number.MAX_SAFE_INTEGER);
  const pageSize = integerParam(query.pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const status = query.status;
  if (page === null || pageSize === null) return null;
  if (status === undefined) return { page, pageSize };
  const known = (EVENT_REQUEST_STATUSES as readonly unknown[]).includes(status);
  return known ? { status: status as EventRequestStatus, page, pageSize } : null;
}

const SAVE_FAILURES = {
  request_not_found: { code: 404, title: "Not Found", detail: "Event request not found" },
  invalid_tables: {
    code: 422,
    title: "Unprocessable Entity",
    refusal: "event-table-not-active",
    detail: "Every table must be an active table of this venue",
  },
  deposit_exceeds_total: {
    code: 422,
    title: "Unprocessable Entity",
    refusal: "event-deposit-over-total",
    detail: "The deposit cannot exceed the total price",
  },
  deposit_currency_unsupported: {
    code: 422,
    title: "Unprocessable Entity",
    refusal: "event-deposit-currency",
    detail: "Deposits are not available in this venue's currency",
  },
  already_accepted: {
    code: 409,
    title: "Conflict",
    refusal: "event-already-accepted",
    detail: "The guest already accepted this proposal",
  },
} as const;

const SEND_FAILURES = {
  proposal_not_found: { code: 404, title: "Not Found", detail: "Proposal not found" },
  already_accepted: SAVE_FAILURES.already_accepted,
  already_sent: {
    code: 409,
    title: "Conflict",
    refusal: "event-link-already-sent",
    detail: "A link was already sent for these terms; revise the proposal to send a new one",
  },
  request_closed: {
    code: 409,
    title: "Conflict",
    refusal: "event-request-closed",
    detail: "This request was declined or has expired",
  },
  event_passed: {
    code: 409,
    title: "Conflict",
    refusal: "event-started",
    detail:
      "This event has already started, so its link would not work. If the start time is wrong, correct it and send again; otherwise decline the request or ask the guest for a new date",
  },
  invalid_tables: SAVE_FAILURES.invalid_tables,
} as const;

const REISSUE_FAILURES = {
  proposal_not_found: SEND_FAILURES.proposal_not_found,
  not_sent: {
    code: 409,
    title: "Conflict",
    refusal: "event-proposal-not-sent",
    detail: "Only a sent proposal can have its link reissued",
  },
  acceptance_in_progress: {
    code: 409,
    title: "Conflict",
    refusal: "event-payment-in-progress",
    detail:
      "A guest is currently completing payment on the existing link; try again in a few minutes",
  },
  request_closed: SEND_FAILURES.request_closed,
  event_passed: SEND_FAILURES.event_passed,
  invalid_tables: SAVE_FAILURES.invalid_tables,
} as const;

const DECLINE_FAILURES = {
  not_found: { code: 404, title: "Not Found", detail: "Event request not found" },
  already_accepted: {
    code: 409,
    title: "Conflict",
    refusal: "event-accepted-cannot-decline",
    detail: "An accepted event request cannot be declined",
  },
} as const;

/** The answer to a refused proposal action; `refusal` is what the app words it from (#15134). */
function sendFailure(
  reply: FastifyReply,
  failure: { code: number; title: string; detail: string; refusal?: string }
) {
  const extensions = failure.refusal ? { code: failure.refusal } : undefined;
  return reply
    .code(failure.code)
    .send(
      createProblemDetails(
        failure.code,
        failure.title,
        failure.detail,
        undefined,
        undefined,
        extensions
      )
    );
}

/** The inbox is the owner's: Manager access (owner or manager membership; Hosts get 403). */
const ownerScope = { venue: "query", access: "manager" } as const;

/**
 * The Big Table (#11562) owner inbox. Every read names the venue and the service
 * filters on it, so another venue's request id is a 404, never a 403.
 */
export const eventRequestRoutes: FastifyPluginAsync = async (fastify) => {
  const { eventRequestService, eventProposalService } = fastify.services;

  fastify.get<{ Querystring: { venueId: string } }>(
    "/",
    {
      preValidation: requireAuth,
      schema: {
        summary: "List the venue's event requests, newest first",
        tags: ["Event requests"],
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const options = parseListQuery(request.query);
      if (!options) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid event request query"));
      }
      return eventRequestService.list(venueId, options);
    })
  );

  fastify.post<{ Querystring: { venueId: string } }>(
    "/",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Create a staff-entered event inquiry (phone/email lead)",
        tags: ["Event requests"],
        querystring: {
          type: "object",
          required: ["venueId"],
          properties: { venueId: { type: "string" } },
        },
        body: { type: "object", additionalProperties: true },
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const parsed = EventRequestBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid event inquiry"));
      }
      // A past-dated request reads as Expired at once, so nothing could be done with it (#15363).
      const venue = await fastify.services.venueService.getById(venueId);
      const today = venueLocalDateString(new Date(), venue?.ianaTimezone ?? "UTC");
      if (parsed.data.requestedDate < today) {
        return reply
          .code(422)
          .send(createProblemDetails(422, "Unprocessable Entity", "That date has passed."));
      }
      const created = await eventRequestService.createByStaff({ ...parsed.data, venueId });
      return reply.code(201).send({ data: created });
    })
  );

  fastify.get<{ Querystring: { venueId: string } }>(
    "/new-count",
    {
      preValidation: requireAuth,
      schema: { summary: "Count the venue's NEW event requests", tags: ["Event requests"] },
    },
    venueScoped(ownerScope, async (_request, _reply, { venueId }) => ({
      data: { count: await eventRequestService.countNew(venueId) },
    }))
  );

  fastify.get<{ Querystring: { venueId: string } }>(
    "/pipeline",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Summarize the venue's Big Table pipeline revenue by status",
        tags: ["Event requests"],
        querystring: {
          type: "object",
          required: ["venueId"],
          properties: { venueId: { type: "string" } },
        },
      },
    },
    venueScoped(ownerScope, async (_request, _reply, { venueId }) => ({
      data: await eventRequestService.pipeline(venueId),
    }))
  );

  fastify.get<{ Params: { id: string }; Querystring: { venueId: string } }>(
    "/:id",
    {
      preValidation: requireAuth,
      schema: { summary: "Get one event request", tags: ["Event requests"] },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const found = await eventRequestService.getById(venueId, request.params.id);
      if (!found) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Event request not found"));
      }
      return { data: found };
    })
  );

  fastify.post<{ Params: { id: string }; Querystring: { venueId: string } }>(
    "/:id/decline",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Decline an event request and any open proposals attached to it",
        tags: ["Event requests"],
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        querystring: {
          type: "object",
          required: ["venueId"],
          properties: { venueId: { type: "string" } },
        },
        body: { type: ["object", "null"], additionalProperties: true },
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const result = await eventRequestService.decline(venueId, request.params.id);
      if (result.ok) return { data: result.request };
      return sendFailure(reply, DECLINE_FAILURES[result.reason]);
    })
  );

  fastify.get<{ Params: { id: string }; Querystring: { venueId: string } }>(
    "/:id/proposals",
    {
      preValidation: requireAuth,
      schema: {
        summary: "List proposals created for an event request, newest first",
        tags: ["Event requests"],
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        querystring: {
          type: "object",
          required: ["venueId"],
          properties: { venueId: { type: "string" } },
        },
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const proposals = await eventProposalService.listByRequest(venueId, request.params.id);
      if (!proposals) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "Event request not found"));
      }
      return { data: proposals };
    })
  );

  fastify.post<{ Params: { id: string }; Querystring: { venueId: string } }>(
    "/:id/proposals",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Create or revise the proposal for an event request",
        description:
          "Stores the table arrangement and terms as a draft. Never changes the real floor plan.",
        tags: ["Event requests"],
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const parsed = EventProposalBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid event proposal"));
      }
      const result = await eventProposalService.save(venueId, request.params.id, parsed.data);
      if (result.ok) return { data: result.proposal };
      return sendFailure(reply, SAVE_FAILURES[result.reason]);
    })
  );

  fastify.post<{
    Params: { id: string; proposalId: string };
    Querystring: { venueId: string };
  }>(
    "/:id/proposals/:proposalId/send",
    {
      preValidation: requireAuth,
      schema: {
        summary:
          "Send a proposal: mint its public link (returned once), email it to the guest and mark the request PROPOSED",
        tags: ["Event requests"],
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const result = await eventProposalService.send(
        venueId,
        request.params.id,
        request.params.proposalId
      );
      if (result.ok) {
        const emailSent = await trySendEmail(
          fastify.notificationPort,
          proposalEmail(result.notice, result.link),
          (error) =>
            // Never the message: a provider error can echo the recipient or the link.
            request.log.error(
              {
                errorName: error instanceof Error ? error.name : typeof error,
                proposalId: result.proposal.id,
              },
              "event proposal email failed"
            )
        );
        return { data: { proposal: result.proposal, link: result.link, emailSent } };
      }
      return sendFailure(reply, SEND_FAILURES[result.reason]);
    })
  );

  fastify.post<{
    Params: { id: string; proposalId: string };
    Querystring: { venueId: string };
  }>(
    "/:id/proposals/:proposalId/reissue-link",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Rotate and return a fresh shareable link for a SENT proposal",
        tags: ["Event requests"],
        params: {
          type: "object",
          required: ["id", "proposalId"],
          properties: { id: { type: "string" }, proposalId: { type: "string" } },
        },
        querystring: {
          type: "object",
          required: ["venueId"],
          properties: { venueId: { type: "string" } },
        },
        body: { type: ["object", "null"], additionalProperties: true },
      },
    },
    venueScoped(ownerScope, async (request, reply, { venueId }) => {
      const result = await eventProposalService.reissueLink(
        venueId,
        request.params.id,
        request.params.proposalId
      );
      if (result.ok) return { data: { proposal: result.proposal, link: result.link } };
      return sendFailure(reply, REISSUE_FAILURES[result.reason]);
    })
  );
};
