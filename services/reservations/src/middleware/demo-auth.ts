import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { JwtVerifier } from "@mbe/auth/fastify";
import {
  ACCESS_TOKENS_PREFIX,
  AVAILABILITY_CONFIG_PREFIX,
  VENUE_GROUPS_PREFIX,
  createProblemDetails,
  venueTeamEndpoints,
} from "@mbe/types";
import {
  demoUserSub,
  isDemoToken,
  isDemoUserSub,
  readDemoSessionToken,
} from "../services/demo-session-token.js";

export const DEMO_CLAIM = "mbeDemo";
export const DEMO_VENUE_CLAIM = "mbeDemoVenueId";
export const DEMO_SESSION_CLAIM = "mbeDemoSessionId";

const FORBIDDEN_PREFIXES = [ACCESS_TOKENS_PREFIX, VENUE_GROUPS_PREFIX] as const;
const VENUE_CREATE_PATH = AVAILABILITY_CONFIG_PREFIX;
const TEAM_PATH_PREFIX = venueTeamEndpoints.get.path.replace("/:id/team", "");

export const isDemoRequest = (request: FastifyRequest): boolean =>
  request.user?.raw?.[DEMO_CLAIM] === true;

export function demoVenueIdOf(request: FastifyRequest): string | null {
  const value = request.user?.raw?.[DEMO_VENUE_CLAIM];
  return typeof value === "string" ? value : null;
}

/**
 * Accepts `mbe_demo_…` bearers and defers every other token to `fallback`.
 * Demo identities never carry admin permissions.
 */
export function createDemoAwareVerifier(fallback: JwtVerifier): JwtVerifier {
  return async (token) => {
    if (!isDemoToken(token)) return fallback(token);
    const claims = readDemoSessionToken(token);
    if (!claims) throw new Error("Invalid demo session token");
    return {
      sub: demoUserSub(claims.sessionId),
      [DEMO_CLAIM]: true,
      [DEMO_VENUE_CLAIM]: claims.venueId,
      [DEMO_SESSION_CLAIM]: claims.sessionId,
    };
  };
}

function requestedVenueId(request: FastifyRequest): string | null {
  const url = new URL(request.url, "http://demo.invalid");
  const fromQuery = url.searchParams.get("venueId");
  if (fromQuery) return fromQuery;
  const params = request.params as { venueId?: unknown } | undefined;
  if (typeof params?.venueId === "string") return params.venueId;
  return null;
}

function forbid(reply: FastifyReply, detail: string) {
  return reply.code(403).send(createProblemDetails(403, "Forbidden", detail));
}

/**
 * Server-side sandbox: a demo bearer may only touch its own clone venue, and
 * may never create venues, mint tokens, or change team membership.
 */
export function registerDemoSessionGuard(fastify: FastifyInstance): void {
  fastify.addHook("preValidation", async (request, reply) => {
    if (!isDemoRequest(request)) return;
    const sessionVenueId = demoVenueIdOf(request);
    if (!sessionVenueId) {
      return forbid(reply, "This demo session is not bound to a venue.");
    }

    const path = request.routeOptions.url ?? "";
    if (request.method === "POST" && path === VENUE_CREATE_PATH) {
      return forbid(reply, "Sign up to create a venue.");
    }
    if (FORBIDDEN_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      return forbid(reply, "Sign up to change this.");
    }
    if (path.startsWith(`${TEAM_PATH_PREFIX}/:id/team`) && request.method !== "GET") {
      return forbid(reply, "Sign up to change this.");
    }

    const named = requestedVenueId(request);
    if (named && named !== sessionVenueId) {
      return forbid(reply, "You do not have access to this venue");
    }
  });
}

export { isDemoUserSub };
