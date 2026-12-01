import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import type { FastifyInstance, InjectOptions } from "fastify";
import { createHmac } from "node:crypto";

// Mock all dependencies
vi.mock("../services/session.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    sessionService: {
      create: vi.fn(),
    },
  };
});

vi.mock("../services/session-trigger.js", () => ({
  triggerSession: vi.fn(),
}));

vi.mock("../services/session-executor.js", () => ({
  executeSession: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../services/remediation-circuit-breaker.js", () => ({
  checkCircuitBreaker: vi.fn().mockReturnValue({ allowed: true }),
  recordRemediationOutcome: vi.fn(),
}));

import { triggerSession } from "../services/session-trigger.js";
import { checkCircuitBreaker } from "../services/remediation-circuit-breaker.js";
import { buildApp } from "../app.js";

describe("Remediation Webhook Routes", () => {
  let app: FastifyInstance;
  const secret = "test-secret";

  // One app per file. @fastify/rate-limit keeps its counter on the app instance,
  // so every request gets its own client IP unless a test pins one (#10806).
  let ipCounter = 0;
  const inject = (opts: InjectOptions) =>
    app.inject({
      remoteAddress: `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
      ...opts,
    });

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    process.env.REMEDIATION_WEBHOOK_SECRET = secret;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const validPayload = {
    source: "grafana",
    alertName: "High Error Rate",
    severity: "critical",
    summary: "Error rate is above 5% on production",
    generatorURL: "https://grafana.example.com",
    labels: { service: "api" },
  };

  it("returns 401 if REMEDIATION_WEBHOOK_SECRET is not configured", async () => {
    delete process.env.REMEDIATION_WEBHOOK_SECRET;

    const response = await inject({
      method: "POST",
      url: "/v1/webhooks/remediation",
      headers: { "content-type": "application/json" },
      payload: validPayload,
    });

    expect(response.statusCode).toBe(401);
    const body = response.json() as { detail: string };
    expect(body.detail).toContain("not configured");
  });

  it("returns 401 for invalid signature", async () => {
    const response = await inject({
      method: "POST",
      url: "/v1/webhooks/remediation",
      headers: {
        "x-remediation-signature": "wrong",
        "content-type": "application/json",
      },
      payload: validPayload,
    });

    expect(response.statusCode).toBe(401);
    const body = response.json() as { detail: string };
    expect(body.detail).toContain("Invalid webhook signature");
  });

  it("returns 400 for invalid payload", async () => {
    const invalidPayload = { source: "invalid" };
    const payloadStr = JSON.stringify(invalidPayload);
    const signature = createHmac("sha256", secret).update(payloadStr).digest("hex");

    const response = await inject({
      method: "POST",
      url: "/v1/webhooks/remediation",
      headers: {
        "x-remediation-signature": signature,
        "content-type": "application/json",
      },
      payload: payloadStr,
    });

    expect(response.statusCode).toBe(400);
    const body = response.json() as { detail: string };
    expect(body.detail).toContain("Invalid alert payload");
  });

  it("returns 200 and skips session creation for 'info' severity", async () => {
    const infoPayload = { ...validPayload, severity: "info" };
    const payloadStr = JSON.stringify(infoPayload);
    const signature = createHmac("sha256", secret).update(payloadStr).digest("hex");

    const response = await inject({
      method: "POST",
      url: "/v1/webhooks/remediation",
      headers: {
        "x-remediation-signature": signature,
        "content-type": "application/json",
      },
      payload: payloadStr,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().sessionId).toBe("");
    expect(triggerSession).not.toHaveBeenCalled();
  });

  it("returns 503 if circuit breaker is open", async () => {
    vi.mocked(checkCircuitBreaker).mockReturnValueOnce({
      allowed: false,
      reason: "Too many recent failures",
    });

    const payloadStr = JSON.stringify(validPayload);
    const signature = createHmac("sha256", secret).update(payloadStr).digest("hex");

    const response = await inject({
      method: "POST",
      url: "/v1/webhooks/remediation",
      headers: {
        "x-remediation-signature": signature,
        "content-type": "application/json",
      },
      payload: payloadStr,
    });

    expect(response.statusCode).toBe(503);
    const body = response.json() as { detail: string };
    expect(body.detail).toBe("Too many recent failures");
  });

  it("creates and executes a session for critical/warning alerts", async () => {
    const mockSession = { id: "remed-session-123" };
    vi.mocked(triggerSession).mockResolvedValueOnce({
      session: mockSession as never,
      accepted: true,
    });

    const payloadStr = JSON.stringify(validPayload);
    const signature = createHmac("sha256", secret).update(payloadStr).digest("hex");

    const response = await inject({
      method: "POST",
      url: "/v1/webhooks/remediation",
      headers: {
        "x-remediation-signature": signature,
        "content-type": "application/json",
      },
      payload: payloadStr,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().sessionId).toBe("remed-session-123");

    expect(triggerSession).toHaveBeenCalledWith(
      expect.objectContaining({
        baseBranch: "main",
        onSettled: expect.any(Function),
      })
    );
  });

  it("returns 503 when concurrency cap is reached", async () => {
    vi.mocked(triggerSession).mockResolvedValueOnce({
      session: null,
      accepted: false,
    });

    const payloadStr = JSON.stringify(validPayload);
    const signature = createHmac("sha256", secret).update(payloadStr).digest("hex");

    const response = await inject({
      method: "POST",
      url: "/v1/webhooks/remediation",
      headers: {
        "x-remediation-signature": signature,
        "content-type": "application/json",
      },
      payload: payloadStr,
    });

    expect(response.statusCode).toBe(503);
  });

  it("caps repeated remediation webhook calls with a 429 (max: 5/minute)", async () => {
    // github[js/missing-rate-limiting] regression coverage — this route's
    // rate limit exists specifically "to prevent alert storms" (see
    // remediation.ts). Use the info-severity fast path so every request
    // resolves the same way without extra mocking.
    const infoPayload = { ...validPayload, severity: "info" };
    const payloadStr = JSON.stringify(infoPayload);
    const signature = createHmac("sha256", secret).update(payloadStr).digest("hex");

    const post = () =>
      inject({
        method: "POST",
        url: "/v1/webhooks/remediation",
        remoteAddress: "10.99.99.99",
        headers: {
          "x-remediation-signature": signature,
          "content-type": "application/json",
        },
        payload: payloadStr,
      });

    const REMEDIATION_RATE_LIMIT_MAX = 5;
    const codes: number[] = [];
    for (let i = 0; i < REMEDIATION_RATE_LIMIT_MAX + 1; i++) {
      codes.push((await post()).statusCode);
    }

    expect(codes.slice(0, REMEDIATION_RATE_LIMIT_MAX)).not.toContain(429);
    expect(codes.at(-1)).toBe(429);
  });
});
