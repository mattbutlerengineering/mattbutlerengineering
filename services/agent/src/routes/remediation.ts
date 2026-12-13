import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { type ProblemDetails, createProblemDetails } from "@mbe/types";
import { sessionsNotRunProblem } from "../lib/sessions-not-run.js";
import { createRawBodyCaptureHook, createVerifiedBodyPreHandler } from "../lib/verified-webhook.js";

// ── Alert payload schema ─────────────────────────────────────────────

const AlertPayloadSchema = z.object({
  source: z.enum(["grafana", "pagerduty", "custom"]),
  alertName: z.string().max(200),
  severity: z.enum(["critical", "warning", "info"]),
  summary: z.string().max(2000),
  labels: z.record(z.string(), z.string()).optional(),
  generatorURL: z.string().url().optional(),
  startsAt: z.string().optional(),
});

type AlertPayload = z.infer<typeof AlertPayloadSchema>;

// ── Route ────────────────────────────────────────────────────────────

export const remediationRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("preParsing", createRawBodyCaptureHook());
  fastify.addHook(
    "preHandler",
    createVerifiedBodyPreHandler({
      header: "x-remediation-signature",
      secretEnv: "REMEDIATION_WEBHOOK_SECRET",
      format: "raw",
    })
  );

  // github[js/missing-rate-limiting] — strict limit to prevent alert storms
  fastify.post<{
    Body: unknown;
    Reply: { sessionId: string } | ProblemDetails;
  }>(
    "/remediation",
    {
      schema: {
        summary: "Remediation webhook receiver",
        operationId: "handleRemediationWebhook",
        description:
          "Receives monitoring alerts (Grafana, PagerDuty, etc.) and triggers " +
          "agent investigation sessions. Circuit breaker prevents alert storms.",
        tags: ["Webhooks"],
        response: {
          200: {
            type: "object",
            properties: { sessionId: { type: "string" } },
          },
          400: { $ref: "AgentProblemDetails#" },
          401: { $ref: "AgentProblemDetails#" },
          503: { $ref: "AgentProblemDetails#" },
        },
      },
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      // 1. Validate payload
      const parseResult = AlertPayloadSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              `Invalid alert payload: ${parseResult.error.message}`
            )
          );
      }

      const payload: AlertPayload = parseResult.data;

      // 3. Skip info-level alerts (log only)
      if (payload.severity === "info") {
        fastify.log.info(
          { alertName: payload.alertName, source: payload.source },
          "Info-level alert received — no action taken"
        );
        return reply.code(200).send({ sessionId: "" });
      }

      // Agent sessions are not run by this service (#11757): refuse before
      // any row is created.
      return reply.code(503).send(sessionsNotRunProblem());
    }
  );
};
