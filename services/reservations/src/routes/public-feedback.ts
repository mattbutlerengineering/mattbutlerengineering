import type { FastifyPluginAsync } from "fastify";
import {
  createProblemDetails,
  GuestFeedbackSubmitSchema,
  publicFeedbackEndpoints,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { DuplicateGuestFeedbackError, verifyFeedbackToken } from "../services/guest-feedback.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { runWithVenueContext } from "../services/venue-context-store.js";
import { VENUE_SCOPE } from "./venue-scope.js";

/**
 * Post-visit guest feedback (#13683). Unauthenticated: the domain-separated
 * HMAC feedback token in the path is the capability (ADR-026 §3.3 item 4, a
 * token source like `manageTokenScoped`). The venue is resolved once through
 * `app_resolve_venue_id` from the (verified) reservation id, then the handler
 * runs inside that venue's RLS context. Every deny is RFC 7807.
 */
const rateLimit = { max: 20, timeWindow: "1 minute" };

const NOT_FOUND = () =>
  createProblemDetails(404, "Not Found", "No feedback request found for this link.");

export const publicFeedbackRoutes: FastifyPluginAsync = async (fastify) => {
  const { guestFeedbackService } = fastify.services;

  /** Verifies the token and resolves the venue, or names the deny to send. */
  async function authorize(
    token: string
  ): Promise<
    | { venueId: string; reservationId: string }
    | { deny: 401 | 404; problem: ReturnType<typeof createProblemDetails> }
  > {
    const verified = verifyFeedbackToken(token);
    if (!verified.valid) {
      const expired = verified.reason === "expired";
      return {
        deny: 401,
        problem: createProblemDetails(
          401,
          expired ? "Link Expired" : "Invalid Token",
          expired ? "This feedback link has expired." : "Invalid or malformed feedback link."
        ),
      };
    }
    const venueId = await resolveVenueId("reservation", verified.reservationId);
    if (!venueId) return { deny: 404, problem: NOT_FOUND() };
    return { venueId, reservationId: verified.reservationId };
  }

  registerEndpoint(fastify, publicFeedbackEndpoints.get, {
    docs: { summary: "Read the post-visit feedback context for a token", tags: ["Public"] },
    config: { rateLimit },
    handler: scoped(async (request, reply) => {
      const auth = await authorize(request.params.token);
      if ("deny" in auth) return reply.code(auth.deny).send(auth.problem);
      return runWithVenueContext(auth.venueId, async () => {
        const data = await guestFeedbackService.getContext(auth.venueId, auth.reservationId);
        if (!data) return reply.code(404).send(NOT_FOUND());
        return { data };
      });
    }),
  });

  registerEndpoint(fastify, publicFeedbackEndpoints.submit, {
    docs: { summary: "Submit post-visit guest feedback", tags: ["Public"] },
    config: { rateLimit },
    handler: scoped(async (request, reply) => {
      const auth = await authorize(request.params.token);
      if ("deny" in auth) return reply.code(auth.deny).send(auth.problem);
      return runWithVenueContext(auth.venueId, async () => {
        try {
          const result = await guestFeedbackService.submit(
            auth.venueId,
            auth.reservationId,
            GuestFeedbackSubmitSchema.parse(request.body)
          );
          if (result === "not_found") return reply.code(404).send(NOT_FOUND());
          return reply.code(201).send({ data: { submitted: true as const } });
        } catch (error) {
          if (error instanceof DuplicateGuestFeedbackError) {
            return reply
              .code(409)
              .send(
                createProblemDetails(
                  409,
                  "Already Submitted",
                  "Feedback was already submitted for this visit."
                )
              );
          }
          throw error;
        }
      });
    }),
  });
};

function scoped<H extends (...args: never[]) => unknown>(handler: H): H {
  Object.defineProperty(handler, VENUE_SCOPE, { value: "token:feedback/public" });
  return handler;
}
