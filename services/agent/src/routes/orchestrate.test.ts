import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";

// Mock all dependencies
vi.mock("../services/session.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    sessionService: {
      list: vi.fn(),
      getById: vi.fn(),
      create: vi.fn(),
      updateStatus: vi.fn(),
      delete: vi.fn(),
      addEvent: vi.fn(),
      listEvents: vi.fn(),
    },
  };
});

vi.mock("../services/session-executor.js", () => ({
  executeSession: vi.fn().mockResolvedValue(undefined),
  cancelSession: vi.fn(),
  getActiveSessionCount: vi.fn().mockReturnValue(0),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("@mbe/agent-core", () => ({
  runOrchestrator: vi.fn(),
  DEFAULT_ORCHESTRATOR_CONFIG: {
    apiBaseUrl: "http://localhost:3003",
    model: "claude-sonnet-4-6",
    sessionModel: "claude-sonnet-4-6",
    maxBudgetPerSession: 1.0,
    maxTurnsPerSession: 50,
    baseBranch: "main",
    maxConcurrentSessions: 3,
  },
}));

import { sessionService } from "../services/session.js";
import { runOrchestrator } from "@mbe/agent-core";
import { buildApp } from "../app.js";

describe("Orchestrate Routes", () => {
  let app: FastifyInstance;

  // Every mock below is static for the whole file (no per-test env or
  // implementation swap that the app factory itself reads), so one app
  // serves all 12 tests instead of paying buildApp()'s plugin-registration
  // cost on each.
  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("POST /v1/orchestrate", () => {
    it("refuses with a 503 problem+json, creates no row and runs no orchestrator (#11757)", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/orchestrate",
        headers: { "x-auth-bypass": "true" },
        payload: { taskDescription: "Build a notification system" },
      });

      expect(response.statusCode).toBe(503);
      expect(JSON.parse(response.body)).toMatchObject({
        status: 503,
        detail: "Agent sessions are not run by this service",
      });
      expect(sessionService.create).not.toHaveBeenCalled();
      expect(runOrchestrator).not.toHaveBeenCalled();
    });

    it("returns 400 for missing taskDescription", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/orchestrate",
        headers: { "x-auth-bypass": "true" },
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 401 without auth even when taskDescription is missing", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/orchestrate",
        headers: {},
        payload: {},
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns 400 for maxBudgetPerSession above the per-session cap", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/orchestrate",
        headers: { "x-auth-bypass": "true" },
        payload: {
          taskDescription: "Task",
          maxBudgetPerSession: 999999,
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 400 for maxTurnsPerSession above the per-session cap", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/orchestrate",
        headers: { "x-auth-bypass": "true" },
        payload: {
          taskDescription: "Task",
          maxTurnsPerSession: 100000,
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 400 for maxConcurrentSessions above the cap", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/orchestrate",
        headers: { "x-auth-bypass": "true" },
        payload: {
          taskDescription: "Task",
          maxConcurrentSessions: 999999,
        },
      });

      expect(response.statusCode).toBe(400);
    });
  });
});
