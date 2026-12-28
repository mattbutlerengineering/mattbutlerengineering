/// <reference types="@fastify/rate-limit" />
import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import {
  CreateGuestAgentTokenRequestSchema,
  GUEST_AGENT_TOKEN_SERVICE_HEADER,
  GuestAgentVerifyBodySchema,
  createProblemDetails,
  guestAgentTokenEndpoints,
  type EndpointRouteGeneric,
  type Reservation,
  type VerifiedGuestAgentToken,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import {
  GuestAgentGuestNotFoundError,
  TooManyGuestAgentTokensError,
  hashGuestAgentToken,
  isGuestAgentToken,
} from "../services/guest-agent-token.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { runWithVenueContext } from "../services/venue-context-store.js";
import { reservationNotFoundProblem } from "./load-reservation-for-manage.js";
import { verifyManageToken } from "../services/manage-token.js";
import {
  guestAgentRateLimitKey,
  registerInternalGuestAgentRoutes,
} from "./internal-guest-agent.js";
import { VENUE_SCOPE } from "./venue-scope.js";

const sha256 = (value: string): Buffer => createHash("sha256").update(value).digest();

function secretsMatch(presented: string, expected: string): boolean {
  return timingSafeEqual(sha256(presented), sha256(expected));
}

function sendProblem(
  reply: FastifyReply,
  status: number,
  title: string,
  detail: string,
  type = "about:blank",
  code?: string
): FastifyReply {
  return reply
    .code(status)
    .send(
      createProblemDetails(status, title, detail, type, undefined, code ? { code } : undefined)
    );
}

function extractBearer(authorization: string | string[] | undefined): string | null {
  if (typeof authorization !== "string") return null;
  if (!authorization.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

interface VerifiedGuestScope {
  readonly venueId: string;
  readonly guestId: string;
  readonly reservation: Reservation;
}

function sendNoProfile(reply: FastifyReply): FastifyReply {
  return sendProblem(
    reply,
    400,
    "Guest Profile Required",
    "This reservation is not linked to a guest profile. A guest profile is required to manage agent tokens.",
    "urn:mbe:problem:guest-profile-required",
    "GUEST_PROFILE_REQUIRED"
  );
}

/**
 * Public guest-token management API and internal verifier (#13690).
 *
 * Guest routes live at `/public/manage/:token/agent-tokens` (covered by the
 * existing `/public` edge and DO ingress prefix) and require a valid manage
 * token opened from an email (`emailedManageToken`), tied to a reservation with a non-null `guestId`, issued for the email on
 * that guest's profile. The internal verifier
 * at `GUEST_AGENT_TOKEN_VERIFY_PATH` validates `Bearer mbe_gat_...`
 * tokens for `services/agent` behind `x-internal-service-token`.
 */
export const publicGuestTokenRoutes: FastifyPluginAsync = async (fastify) => {
  const { guestAgentTokenService, guestService, reservationService, venueService } =
    fastify.services;

  // Per-guest limiters evaluated after the manage token resolves `{ venueId, guestId }`.
  // Paired with route-level per-IP `config.rateLimit`.
  type RateLimitCheck = ReturnType<typeof fastify.createRateLimit>;
  const perGuestLimiters = new Map<string, RateLimitCheck>();
  const guestLimiterFor = (bucket: string, max: number): RateLimitCheck => {
    const existing = perGuestLimiters.get(bucket);
    if (existing) return existing;
    const limiter = fastify.createRateLimit({
      max,
      timeWindow: "1 minute",
      keyGenerator: (request: FastifyRequest) => {
        const key = (request as FastifyRequest & { guestRateKey?: string }).guestRateKey;
        return key ?? request.ip;
      },
    });
    perGuestLimiters.set(bucket, limiter);
    return limiter;
  };

  async function withVerifiedGuestScope<T>(
    request: FastifyRequest<{ Params: { token: string } }>,
    reply: FastifyReply,
    bucket: string,
    perGuestMax: number,
    handler: (scope: VerifiedGuestScope) => Promise<T>
  ): Promise<unknown> {
    const result = verifyManageToken(request.params.token);
    if (!result.valid && result.expired) {
      return sendProblem(reply, 410, "Token Expired", "This manage link has expired");
    }
    if (!result.valid || !result.reservationId) {
      return sendProblem(reply, 401, "Invalid Token", "Invalid or malformed token");
    }

    // Anyone can type a guest's email into a booking. Only a link opened from that mailbox shows
    // the profile is theirs, and the answer must not say whether there is one.
    if (!result.emailed) return sendNoProfile(reply);

    const venueId = await resolveVenueId("reservation", result.reservationId);
    if (!venueId) return reply.code(404).send(reservationNotFoundProblem());

    return runWithVenueContext(venueId, async () => {
      const reservation = await reservationService.getById(result.reservationId!);
      if (!reservation) return reply.code(404).send(reservationNotFoundProblem());

      if (
        (reservation.guestEmail ?? "").toLowerCase() !== (result.guestEmail ?? "").toLowerCase()
      ) {
        return sendProblem(reply, 403, "Forbidden", "Token does not match reservation");
      }

      if (!reservation.guestId) {
        return sendNoProfile(reply);
      }

      // Agent tokens belong to the guest profile, so the manage token must be for the profile's
      // own email, not only the booking's.
      const guest = await guestService.getById(reservation.guestId);
      const profileEmail = guest?.venueId === venueId ? guest.email?.toLowerCase() : undefined;
      if (!profileEmail || profileEmail !== result.guestEmail?.toLowerCase()) {
        return sendProblem(
          reply,
          403,
          "Forbidden",
          "Agent tokens can only be managed with the email on the guest profile."
        );
      }

      (request as FastifyRequest & { guestRateKey?: string }).guestRateKey =
        `guest-agent-token:${bucket}:${venueId}:${reservation.guestId}`;
      const limit = await guestLimiterFor(bucket, perGuestMax)(request);
      if (!limit.isAllowed && limit.isExceeded) {
        reply.header("Retry-After", limit.ttlInSeconds);
        return sendProblem(
          reply,
          429,
          "Too Many Requests",
          "Too many requests for this guest. Please try again shortly."
        );
      }

      return handler({ venueId, guestId: reservation.guestId, reservation });
    });
  }

  const mintEndpoint = guestAgentTokenEndpoints.mint;
  const mintHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof mintEndpoint>>,
    reply: FastifyReply
  ) =>
    withVerifiedGuestScope(request, reply, "mint", 5, async ({ venueId, guestId }) => {
      const parsed = CreateGuestAgentTokenRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendProblem(
          reply,
          400,
          "Invalid Request",
          parsed.error.issues[0]?.message ?? "Invalid guest agent token request"
        );
      }
      try {
        const minted = await guestAgentTokenService.mint(venueId, guestId, parsed.data);
        request.log.info(
          { venueId, guestId, tokenId: minted.id, prefix: minted.prefix },
          "guest agent token minted"
        );
        return reply.code(201).send({ data: minted });
      } catch (error) {
        if (error instanceof TooManyGuestAgentTokensError) {
          return sendProblem(reply, 409, "Conflict", error.message);
        }
        if (error instanceof GuestAgentGuestNotFoundError) {
          return sendProblem(reply, 404, "Not Found", error.message);
        }
        throw error;
      }
    });
  Object.defineProperty(mintHandler, VENUE_SCOPE, { value: "token:manage/public" });

  registerEndpoint(fastify, mintEndpoint, {
    docs: {
      summary: "Mint a scoped guest agent token (plaintext returned once)",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    handler: mintHandler as never,
  });

  const listEndpoint = guestAgentTokenEndpoints.list;
  const listHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof listEndpoint>>,
    reply: FastifyReply
  ) =>
    withVerifiedGuestScope(request, reply, "list", 20, async ({ venueId, guestId }) => {
      const items = await guestAgentTokenService.list(venueId, guestId);
      return reply.code(200).send({ data: items });
    });
  Object.defineProperty(listHandler, VENUE_SCOPE, { value: "token:manage/public" });

  registerEndpoint(fastify, listEndpoint, {
    docs: {
      summary: "List active and revoked guest agent tokens for the reservation's guest",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    handler: listHandler as never,
  });

  const revokeEndpoint = guestAgentTokenEndpoints.revoke;
  const revokeHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof revokeEndpoint>>,
    reply: FastifyReply
  ) =>
    withVerifiedGuestScope(request, reply, "revoke", 10, async ({ venueId, guestId }) => {
      const revoked = await guestAgentTokenService.revoke(venueId, guestId, request.params.id);
      if (!revoked) {
        return sendProblem(reply, 404, "Not Found", "Token not found");
      }
      request.log.info(
        { venueId, guestId, tokenId: request.params.id },
        "guest agent token revoked"
      );
      return reply.code(204).send();
    });
  Object.defineProperty(revokeHandler, VENUE_SCOPE, { value: "token:manage/public" });

  registerEndpoint(fastify, revokeEndpoint, {
    docs: {
      summary: "Revoke a guest agent token owned by the reservation's guest",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    handler: revokeHandler as never,
  });

  const verifyEndpoint = guestAgentTokenEndpoints.verify;
  const verifyHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof verifyEndpoint>>,
    reply: FastifyReply
  ) => {
    const expectedSecret = process.env.INTERNAL_SERVICE_TOKEN;
    if (!expectedSecret) {
      return sendProblem(
        reply,
        503,
        "Service Unavailable",
        "Internal guest token verification is not configured."
      );
    }

    const presentedSecret = request.headers[GUEST_AGENT_TOKEN_SERVICE_HEADER];
    if (typeof presentedSecret !== "string" || !secretsMatch(presentedSecret, expectedSecret)) {
      return sendProblem(reply, 401, "Unauthorized", "Invalid internal service token.");
    }

    const token = extractBearer(request.headers.authorization);
    if (!token || !isGuestAgentToken(token)) {
      return sendProblem(
        reply,
        401,
        "Invalid Token",
        "A valid guest agent bearer token is required.",
        "about:blank",
        "INVALID_PREFIX"
      );
    }

    const tokenHash = hashGuestAgentToken(token);
    const venueId = await resolveVenueId("guest_agent_token_hash", tokenHash);
    if (!venueId) {
      return sendProblem(
        reply,
        401,
        "Invalid Token",
        "Guest agent token is invalid, revoked, or expired.",
        "about:blank",
        "NOT_FOUND"
      );
    }

    const result = await guestAgentTokenService.verify(venueId, token);
    if (!result.ok) {
      return sendProblem(
        reply,
        401,
        "Invalid Token",
        "Guest agent token is invalid, revoked, or expired.",
        "about:blank",
        result.reason
      );
    }

    const venue = await runWithVenueContext(venueId, () => venueService.getById(venueId));
    if (!venue?.slug) {
      return sendProblem(
        reply,
        401,
        "Invalid Token",
        "Guest agent token is invalid, revoked, or expired.",
        "about:blank",
        "NOT_FOUND"
      );
    }

    const data: VerifiedGuestAgentToken = {
      tokenId: result.token.id,
      venueId: result.token.venueId,
      venueSlug: venue.slug,
      guestId: result.token.guestId,
      prefix: result.token.prefix,
      label: result.token.label,
      scopes: {
        maxPartySize: result.token.maxPartySize,
        maxDepositCents: result.token.maxDepositCents,
        shareDietary: result.token.shareDietary,
        allowCancel: result.token.allowCancel,
      },
    };
    return reply.code(200).send({ data });
  };
  Object.defineProperty(verifyHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, verifyEndpoint, {
    docs: {
      summary: "Verify a guest agent bearer token for internal services",
      tags: ["Internal"],
    },
    config: {
      rateLimit: {
        max: 60,
        timeWindow: "1 minute",
        keyGenerator: guestAgentRateLimitKey({ secretsMatch, extractBearer }),
      },
    },
    preValidation: async (request) => {
      const parsed = GuestAgentVerifyBodySchema.safeParse(request.body ?? {});
      if (request.body === undefined && parsed.success) {
        request.body = parsed.data;
      }
    },
    handler: verifyHandler,
  });

  registerInternalGuestAgentRoutes(fastify, {
    secretsMatch,
    extractBearer,
    sendProblem,
  });
};
