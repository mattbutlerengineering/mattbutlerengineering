import type { FastifyPluginAsync } from "fastify";
import type { ProblemDetails } from "@mbe/types";
import { createRawBodyCaptureHook, createVerifiedBodyPreHandler } from "../lib/verified-webhook.js";
import { defaultDeliveryDedupStore } from "../services/webhook-delivery-dedup.js";

export const webhookRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("preParsing", createRawBodyCaptureHook());
  fastify.addHook(
    "preHandler",
    createVerifiedBodyPreHandler({
      header: "x-hub-signature-256",
      secretEnv: "GITHUB_WEBHOOK_SECRET",
      format: "sha256=",
    })
  );

  // POST /v1/webhooks/github — Verify and acknowledge GitHub webhook events
  // github[js/missing-rate-limiting] — restrictive limit for high-impact webhook
  fastify.post<{
    Body: unknown;
    Reply: { received: true } | ProblemDetails;
  }>(
    "/github",
    {
      schema: {
        summary: "GitHub webhook receiver",
        operationId: "handleGitHubWebhook",
        description:
          "Verifies the signature and acknowledges GitHub webhook events. " +
          "Agent sessions are not run by this service, so no event starts one; " +
          "events are acknowledged with 2xx so GitHub neither retries nor disables the hook.",
        tags: ["Webhooks"],
        response: {
          200: {
            type: "object",
            properties: { received: { type: "boolean" } },
          },
          401: { $ref: "AgentProblemDetails#" },
        },
      },
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request) => {
      const eventType = request.headers["x-github-event"] as string | undefined;
      const deliveryId = request.headers["x-github-delivery"] as string | undefined;

      if (deliveryId && !defaultDeliveryDedupStore.claim(deliveryId)) {
        fastify.log.info({ deliveryId, eventType }, "Duplicate GitHub webhook delivery — skipping");
        return { received: true };
      }

      fastify.log.info({ eventType, deliveryId }, "GitHub webhook acknowledged — no session run");
      return { received: true };
    }
  );
};
