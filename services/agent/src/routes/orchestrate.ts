import type { FastifyPluginAsync } from "fastify";
import type { ApiResponse, ProblemDetails } from "@mbe/types";
import type { OrchestratorResult } from "@mbe/agent-core";
import { requireAuth } from "@mbe/auth/fastify";
import { sessionsNotRunProblem } from "../lib/sessions-not-run.js";

interface OrchestrateBody {
  taskDescription: string;
  model?: string;
  sessionModel?: string;
  maxBudgetPerSession?: number;
  maxTurnsPerSession?: number;
  baseBranch?: string;
  maxConcurrentSessions?: number;
}

interface OrchestrateResponse {
  parentSessionId: string;
  status: OrchestratorResult["status"];
  childSessionIds: readonly string[];
  summary: string;
  totalCostUsd: number;
  durationMs: number;
}

export const orchestrateRoutes: FastifyPluginAsync = async (fastify) => {
  // POST /v1/orchestrate — Decompose a task into sub-sessions
  fastify.post<{
    Body: OrchestrateBody;
    Reply: ApiResponse<OrchestrateResponse> | ProblemDetails;
  }>(
    "/",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Orchestrate a complex task",
        operationId: "orchestrateTask",
        description:
          "Decomposes a complex task into independent sub-tasks, creates agent sessions " +
          "for each, monitors them to completion, and returns a synthesis.",
        tags: ["Orchestration"],
        body: {
          type: "object",
          required: ["taskDescription"],
          properties: {
            taskDescription: { type: "string", minLength: 1 },
            model: {
              type: "string",
              description: "Model for the orchestrator agent",
            },
            sessionModel: {
              type: "string",
              description: "Model for child coding sessions",
            },
            maxBudgetPerSession: {
              type: "number",
              minimum: 0.01,
              maximum: 10.0,
              description: "Budget cap per child session in USD",
            },
            maxTurnsPerSession: {
              type: "number",
              minimum: 1,
              maximum: 200,
              description: "Max turns per child session",
            },
            baseBranch: { type: "string" },
            maxConcurrentSessions: {
              type: "number",
              minimum: 1,
              maximum: 10,
              description: "Max child sessions to run in parallel",
            },
          },
        },
        response: {
          200: {
            description: "Orchestration result",
            type: "object",
            properties: {
              data: {
                type: "object",
                properties: {
                  parentSessionId: { type: "string" },
                  status: {
                    type: "string",
                    enum: ["succeeded", "failed", "partially_succeeded", "in_progress"],
                  },
                  childSessionIds: {
                    type: "array",
                    items: { type: "string" },
                  },
                  summary: { type: "string" },
                  totalCostUsd: { type: "number" },
                  durationMs: { type: "number" },
                },
              },
            },
          },
          400: { $ref: "AgentProblemDetails#" },
          429: { $ref: "AgentProblemDetails#" },
          503: { $ref: "AgentProblemDetails#" },
        },
      },
    },
    async (_request, reply) => {
      // Agent sessions are not run by this service (#11757): runs happen
      // locally and in Actions. Refuse before any row or slot is created.
      return reply.code(503).send(sessionsNotRunProblem());
    }
  );
};
