import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, DemoEventBodySchema, publicDemoEndpoints } from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { resetDemoSession, startDemoSession } from "../services/demo-session.js";
import { isDemoToken, readDemoSessionToken } from "../services/demo-session-token.js";
import { serviceLog } from "../services/service-log.js";

const SESSION_RATE_LIMIT = { max: 10, timeWindow: "1 hour" } as const;
const RESET_RATE_LIMIT = { max: 20, timeWindow: "1 hour" } as const;

function bearer(request: { headers: { authorization?: string } }): string | null {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length);
}

export const publicDemoRoutes: FastifyPluginAsync = async (fastify) => {
  registerEndpoint(fastify, publicDemoEndpoints.start, {
    docs: { summary: "Start an anonymous Hospitality demo session", tags: ["Public"] },
    config: { public: true, rateLimit: SESSION_RATE_LIMIT },
    handler: async (_request, reply) => {
      const session = await startDemoSession();
      serviceLog().info({ sessionId: session.sessionId }, "demo session started");
      return reply.code(201).send({ data: session });
    },
  });

  registerEndpoint(fastify, publicDemoEndpoints.reset, {
    docs: { summary: "Reset the current Hospitality demo session", tags: ["Public"] },
    config: { public: true, rateLimit: RESET_RATE_LIMIT },
    handler: async (request, reply) => {
      const token = bearer(request);
      const claims = token && isDemoToken(token) ? readDemoSessionToken(token) : null;
      if (!claims) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "A live demo session is required."));
      }
      const reset = await resetDemoSession(claims);
      if (!reset) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "A live demo session is required."));
      }
      serviceLog().info({ sessionId: reset.sessionId }, "demo session reset");
      return { data: reset };
    },
  });

  registerEndpoint(fastify, publicDemoEndpoints.event, {
    docs: { summary: "Record a demo analytics action", tags: ["Public"] },
    config: { public: true, rateLimit: { max: 60, timeWindow: "1 minute" } },
    handler: async (request, reply) => {
      const { action } = DemoEventBodySchema.parse(request.body);
      serviceLog().info({ action }, "demo action");
      return reply.code(204).send();
    },
  });
};
