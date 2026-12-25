import type { FastifyInstance } from "fastify";
import { createServiceApp, type AppOptions } from "@mbe/service-bootstrap";
import { registerSchemas } from "./schemas/index.js";
import { sessionRoutes } from "./routes/sessions.js";
import { sessionEventsRoutes } from "./routes/session-events.js";
import { orchestrateRoutes } from "./routes/orchestrate.js";
import { remediationRoutes } from "./routes/remediation.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { genUiRoutes } from "./routes/gen-ui.js";
import { genSpecsRoutes } from "./routes/gen-specs.js";
import { genAgentConfirmRoutes, genAgentRoutes } from "./routes/gen-agent.js";
import { genAgentUndoRoutes } from "./routes/gen-agent-undo.js";
import { genOnboardingRoutes } from "./routes/gen-onboarding.js";
import { genFormFillRoutes } from "./routes/gen-form-fill.js";
import { floorPlanImportRoutes } from "./routes/floor-plan-import-route.js";
import { feedbackRoutes } from "./routes/feedback.js";
import { chatConversationRoutes } from "./routes/chat-conversations.js";
import { chatHandoffRoutes } from "./routes/chat-handoffs.js";
import { agentMemoryRoutes } from "./routes/agent-memory.js";
import { venueKnowledgeRoutes } from "./routes/venue-knowledge.js";
import { agentAutonomyRoutes } from "./routes/agent-autonomy.js";
import { preServiceNudgeRoutes } from "./routes/pre-service-nudges.js";
import { MCP_PATH, mcpRoutes } from "./routes/mcp.js";
import { GUEST_MCP_PATH, guestMcpRoutes } from "./routes/guest-mcp.js";
import { PUBLIC_GUEST_BOT_AUTH_EXCLUDE, publicGuestBotRoutes } from "./routes/public-guest-bot.js";
import { db } from "./services/database.js";

/**
 * Creates the Fastify application instance.
 */
export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const fastify = await createServiceApp(
    {
      swagger: {
        title: "MBE Agent API",
        description: "API for AI agent sessions and orchestration",
        serverUrl: "http://localhost:3003",
      },
      registerSchemas,
      // /api/gen/mcp authenticates a personal access token itself (a PAT is not a JWT).
      // /api/gen/guest-mcp authenticates a guest agent token itself (a mbe_gat_ is not a JWT).
      // /public/venues/:slug/bot is the unauthenticated read-only Guest Concierge Bot (#12949).
      authExcludePaths: [MCP_PATH, GUEST_MCP_PATH, PUBLIC_GUEST_BOT_AUTH_EXCLUDE],
      database: {
        db,
        healthRoutes: [
          { path: "/health", operationId: "getAgentHealth" },
          { path: "/api/gen/health", operationId: "getAgentHealthApiGen" },
        ],
      },
    },
    options
  );

  // Register routes
  await fastify.register(sessionRoutes, { prefix: "/v1/sessions" });
  await fastify.register(sessionEventsRoutes, { prefix: "/v1/sessions" });
  await fastify.register(orchestrateRoutes, { prefix: "/v1/orchestrate" });
  await fastify.register(webhookRoutes, { prefix: "/v1/webhooks" });
  await fastify.register(remediationRoutes, { prefix: "/v1/webhooks" });
  await fastify.register(genUiRoutes);
  await fastify.register(genSpecsRoutes);
  await fastify.register(genAgentRoutes);
  await fastify.register(genAgentConfirmRoutes);
  await fastify.register(genAgentUndoRoutes);
  await fastify.register(genOnboardingRoutes);
  await fastify.register(genFormFillRoutes);
  await fastify.register(floorPlanImportRoutes);
  await fastify.register(feedbackRoutes);
  await fastify.register(chatConversationRoutes);
  await fastify.register(chatHandoffRoutes);
  await fastify.register(agentMemoryRoutes);
  await fastify.register(venueKnowledgeRoutes);
  await fastify.register(agentAutonomyRoutes);
  await fastify.register(preServiceNudgeRoutes);
  await fastify.register(mcpRoutes);
  await fastify.register(guestMcpRoutes);
  await fastify.register(publicGuestBotRoutes);

  return fastify;
}

declare module "fastify" {
  interface FastifyContextConfig {
    /** Explicit marker for intentionally unauthenticated routes (ADR-068). */
    public?: boolean;
  }
}
