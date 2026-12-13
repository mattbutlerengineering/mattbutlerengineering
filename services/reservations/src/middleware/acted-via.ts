import type { FastifyInstance } from "fastify";
import { actedViaFrom, type ActedVia } from "../services/reservation-events.js";

export const ACTED_VIA_HEADER = "x-acted-via";

declare module "fastify" {
  interface FastifyRequest {
    /** `"agent"` when the caller sent `x-acted-via: agent`; any other value is null (#12050). */
    actedVia: ActedVia | null;
  }
}

/**
 * Reads the allowlisted `x-acted-via` header onto `request.actedVia`. A caller can only
 * label its own actions as the agent's; it cannot hide one, so the header needs no trust.
 */
export function registerActedVia(fastify: FastifyInstance): void {
  fastify.decorateRequest("actedVia", null);
  fastify.addHook("onRequest", async (request) => {
    request.actedVia = actedViaFrom(request.headers[ACTED_VIA_HEADER]);
  });
}
