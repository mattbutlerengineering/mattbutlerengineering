import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails } from "@mbe/types";
import { getProposalPublicView } from "../services/public-proposal.js";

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
          venue: { name: v.venue.name, slug: v.venue.slug, currencyCode: v.venue.currencyCode },
          date: v.date,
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
};
