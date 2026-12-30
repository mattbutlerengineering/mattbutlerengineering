import { createHmac } from "node:crypto";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import type { FastifyInstance, InjectOptions } from "fastify";

vi.mock("@mbe/agent-core", () => ({
  extractIssueIntent: vi.fn().mockResolvedValue(null),
}));

vi.mock("../services/session.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    sessionService: {
      list: vi.fn(),
      getById: vi.fn(),
      create: vi.fn(),
      countCiRetries: vi.fn(),
      updateStatus: vi.fn(),
      delete: vi.fn(),
      addEvent: vi.fn(),
      listEvents: vi.fn(),
    },
  };
});

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.stubGlobal("fetch", vi.fn());

const mockFetch = vi.mocked(fetch);

import { sessionService } from "../services/session.js";
import { buildApp } from "../app.js";
import { extractIssueIntent } from "@mbe/agent-core";

const WEBHOOK_SECRET = "test-webhook-secret";
const readEnv = () => [process.env.GITHUB_TOKEN, process.env.GITHUB_WEBHOOK_SECRET];
const envBefore = readEnv();

function signPayload(payload: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
}

const issueLabeledPayload = {
  action: "labeled",
  label: { name: "agent" },
  issue: {
    number: 42,
    title: "Fix the login bug",
    body: "The login page throws a 500 error",
    html_url: "https://github.com/org/repo/issues/42",
    labels: [{ name: "agent" }],
  },
  repository: { full_name: "org/repo", default_branch: "main" },
  sender: { login: "collaborator", type: "User" },
};

describe("Webhook Routes", () => {
  let app: FastifyInstance;

  // One app per file. @fastify/rate-limit keeps its counter on the app instance,
  // so every request gets its own client IP unless a test pins one (#10806).
  let ipCounter = 0;
  const inject = (opts: InjectOptions) =>
    app.inject({
      remoteAddress: `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
      ...opts,
    });

  const signedPost = (event: string, payload: object, deliveryId?: string) =>
    inject({
      method: "POST",
      url: "/v1/webhooks/github",
      payload,
      headers: {
        "x-github-event": event,
        "x-hub-signature-256": signPayload(JSON.stringify(payload), WEBHOOK_SECRET),
        ...(deliveryId ? { "x-github-delivery": deliveryId } : {}),
      },
    });

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", WEBHOOK_SECRET);
    vi.stubEnv("GITHUB_TOKEN", "test-github-token");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  describe("POST /v1/webhooks/github", () => {
    it("returns 401 when signature is missing", async () => {
      const response = await inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { action: "labeled" },
        headers: { "x-github-event": "issues" },
      });
      expect(response.statusCode).toBe(401);
    });

    it("returns 401 when signature is invalid", async () => {
      const response = await inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { action: "labeled" },
        headers: { "x-github-event": "issues", "x-hub-signature-256": "sha256=invalid" },
      });
      expect(response.statusCode).toBe(401);
    });

    it("returns 401 when secret is not configured", async () => {
      vi.stubEnv("GITHUB_WEBHOOK_SECRET", undefined);
      const response = await inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { action: "labeled" },
        headers: { "x-github-event": "issues" },
      });
      expect(response.statusCode).toBe(401);
    });

    // Agent sessions are not run by this service (#11757): events are
    // acknowledged so GitHub neither retries nor disables the hook, but none
    // of them starts work.
    it.each([
      ["issues", issueLabeledPayload],
      [
        "issue_comment",
        {
          action: "created",
          comment: {
            body: "/agent fix it",
            html_url: "https://github.com/org/repo/pull/7#c1",
            user: { login: "collaborator" },
          },
          issue: {
            number: 7,
            title: "A PR",
            html_url: "https://github.com/org/repo/pull/7",
            pull_request: { url: "https://api.github.com/repos/org/repo/pulls/7" },
          },
          repository: { full_name: "org/repo", default_branch: "main" },
          sender: { login: "collaborator", type: "User" },
        },
      ],
      [
        "check_run",
        {
          action: "completed",
          check_run: {
            conclusion: "failure",
            name: "CI Gate",
            head_sha: "abc123",
            check_suite: { head_branch: "agent/fix-1" },
          },
          repository: { full_name: "org/repo", default_branch: "main" },
        },
      ],
      ["push", { action: "created" }],
    ])("acknowledges a signed %s event with 200 and starts no session", async (event, payload) => {
      const response = await signedPost(event, payload);

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ received: true });

      await new Promise((resolve) => setImmediate(resolve));
      expect(sessionService.create).not.toHaveBeenCalled();
      expect(extractIssueIntent).not.toHaveBeenCalled();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("treats a replayed x-github-delivery as a no-op", async () => {
      const first = await signedPost("issues", issueLabeledPayload, "delivery-1");
      const replay = await signedPost("issues", issueLabeledPayload, "delivery-1");

      expect(first.statusCode).toBe(200);
      expect(replay.statusCode).toBe(200);
      expect(sessionService.create).not.toHaveBeenCalled();
    });

    it("caps repeated github webhook calls with a 429 (max: 20/minute)", async () => {
      const payload = { action: "created" };
      const signature = signPayload(JSON.stringify(payload), WEBHOOK_SECRET);

      const post = () =>
        inject({
          method: "POST",
          url: "/v1/webhooks/github",
          remoteAddress: "10.99.99.99",
          payload,
          headers: { "x-github-event": "push", "x-hub-signature-256": signature },
        });

      const GITHUB_WEBHOOK_RATE_LIMIT_MAX = 20;
      const codes: number[] = [];
      for (let i = 0; i < GITHUB_WEBHOOK_RATE_LIMIT_MAX + 1; i++) {
        codes.push((await post()).statusCode);
      }

      expect(codes.slice(0, GITHUB_WEBHOOK_RATE_LIMIT_MAX)).not.toContain(429);
      expect(codes.at(-1)).toBe(429);
    });
  });
});

// Test files share a worker, so a value left behind reaches the next file (#15074).
it("leaves the environment as it found it", () => {
  expect(readEnv()).toEqual(envBefore);
});
