import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails } from "@mbe/types";
import { PublicProposalDeclineBodySchema } from "@mbe/types/schemas";
import { getProposalPublicView } from "../services/public-proposal.js";
import { acceptProposal, declineProposal } from "../services/eventAccept.js";

/**
 * Public Big Table proposal view (#11813). The link token alone authorises this read-only,
 * allow-listed payload: no guest identity, notes or ids. The response is rebuilt field by
 * field so a service change can never leak owner-only data. Bad-token guessing is bounded by
 * the per-IP limit; the token is 256 random bits and only its hash is looked up.
 */
export const publicProposalRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get<{ Params: { token: string } }>(
    "/public/v1/proposals/:token",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const result = await getProposalPublicView(request.params.token);
      if (result.kind === "missing") {
        return reply
          .status(404)
          .send(createProblemDetails(404, "Not Found", "This proposal was not found"));
      }
      const v = result.view;
      return reply.status(200).send({
        data: {
          venue: {
            name: v.venue.name,
            slug: v.venue.slug,
            currencyCode: v.venue.currencyCode,
            ...(v.venue.address ? { address: v.venue.address } : {}),
            ...(v.venue.phone ? { phone: v.venue.phone } : {}),
            ...(v.venue.theme ? { theme: v.venue.theme } : {}),
            ...(v.venue.cancellationPolicy
              ? {
                  cancellationPolicy: {
                    freeCancellationHours: v.venue.cancellationPolicy.freeCancellationHours,
                    lateCancellationFeePercent:
                      v.venue.cancellationPolicy.lateCancellationFeePercent,
                    noShowFeePercent: v.venue.cancellationPolicy.noShowFeePercent,
                  },
                }
              : {}),
          },
          date: v.date,
          startTime: v.startTime,
          endTime: v.endTime,
          status: v.status,
          seatCount: v.seatCount,
          pricePerHeadCents: v.pricePerHeadCents,
          minimumSpendCents: v.minimumSpendCents,
          depositCents: v.depositCents,
          arrangement: { tableIds: v.arrangement.tableIds },
          floorPlan: v.floorPlan
            ? { id: v.floorPlan.id, name: v.floorPlan.name, layoutJson: v.floorPlan.layoutJson }
            : null,
          tables: v.tables.map((t) => ({
            id: t.id,
            name: t.name,
            capacity: t.capacity,
            floorPlanId: t.floorPlanId,
            shapeMetadata: t.shapeMetadata,
          })),
        },
      });
    }
  );

  /**
   * Accept (#11814): holds every arrangement table and starts the immediate-capture deposit.
   * The proposal turns ACCEPTED only when the deposit settles (webhook), never from this
   * response. The per-IP cap is tight: every call can reach Stripe.
   */
  fastify.post<{ Params: { token: string } }>(
    "/public/v1/proposals/:token/accept",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const outcome = await acceptProposal(request.params.token, {
        payments: fastify.payments,
        deposits: fastify.services.depositService,
      });
      switch (outcome.kind) {
        case "missing":
          return reply
            .status(404)
            .send(createProblemDetails(404, "Not Found", "This proposal was not found"));
        case "expired":
          return reply
            .status(410)
            .send(createProblemDetails(410, "Gone", "This proposal is no longer open"));
        case "conflict":
          return reply
            .status(409)
            .send(
              createProblemDetails(
                409,
                "Conflict",
                "One of the tables is no longer available. Ask the venue for a new proposal."
              )
            );
        case "payment_unavailable":
          return reply
            .status(502)
            .send(
              createProblemDetails(
                502,
                "Bad Gateway",
                "Could not start the deposit with the payment provider. Please try again."
              )
            );
        case "accepted":
          return reply.status(200).send({ data: { status: "ACCEPTED" } });
        case "payment_required":
          return reply.status(200).send({
            data: {
              status: "PAYMENT_REQUIRED",
              clientSecret: outcome.clientSecret,
              amountCents: outcome.amountCents,
              currency: outcome.currency,
            },
          });
      }
    }
  );

  /**
   * Guest declines or requests changes on a sent proposal (#12878). Token-scoped, releasing any
   * live holds and persisting the optional guest note for the venue operator.
   */
  fastify.post<{ Params: { token: string } }>(
    "/public/v1/proposals/:token/decline",
    {
      config: { public: true, rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        summary: "Decline or request changes on a public proposal",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["token"],
          properties: { token: { type: "string" } },
        },
        body: { type: ["object", "null"], additionalProperties: true },
      },
    },
    async (request, reply) => {
      const parsed = PublicProposalDeclineBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply
          .status(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid decline note"));
      }
      const outcome = await declineProposal(request.params.token, parsed.data.note, undefined, {
        requestChanges: parsed.data.requestChanges,
      });
      switch (outcome.kind) {
        case "missing":
          return reply
            .status(404)
            .send(createProblemDetails(404, "Not Found", "This proposal was not found"));
        case "expired":
          return reply
            .status(410)
            .send(createProblemDetails(410, "Gone", "This proposal is no longer open"));
        case "conflict":
          return reply
            .status(409)
            .send(
              createProblemDetails(
                409,
                "Conflict",
                "This proposal has already been accepted and cannot be declined."
              )
            );
        case "declined":
          return reply.status(200).send({ data: { status: "DECLINED" } });
        case "changes_requested":
          return reply.status(200).send({ data: { status: "CHANGES_REQUESTED" } });
      }
    }
  );
};
