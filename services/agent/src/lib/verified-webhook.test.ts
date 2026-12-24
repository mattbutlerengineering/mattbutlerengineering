import { createHmac } from "node:crypto";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createVerifiedBodyPreHandler } from "./verified-webhook.js";

vi.mock("../services/session.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    sessionService: {
      list: vi.fn(),
      getById: vi.fn(),
      create: vi.fn().mockResolvedValue({ id: "test-session" }),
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

vi.stubGlobal("fetch", vi.fn());

import { buildApp } from "../app.js";

describe("verifiedWebhook plugin", () => {
  let app: FastifyInstance;

  const secret = "test-secret";

  // Every mock below is static for the whole describe (no per-test env or
  // implementation swap that the app factory itself reads), so one app
  // serves all 6 tests instead of paying buildApp()'s plugin-registration
  // cost on each.
  beforeAll(async () => {
    process.env.GITHUB_WEBHOOK_SECRET = secret;
    process.env.GITHUB_TOKEN = "test-github-token";
    process.env.REMEDIATION_WEBHOOK_SECRET = secret;
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
    delete process.env.GITHUB_TOKEN;
    delete process.env.REMEDIATION_WEBHOOK_SECRET;
    await app.close();
  });

  describe("format: 'sha256='", () => {
    it("accepts a valid signature", async () => {
      const payload = { test: true };
      const payloadStr = JSON.stringify(payload);
      const signature = `sha256=${createHmac("sha256", secret).update(payloadStr).digest("hex")}`;

      const response = await app.inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload,
        headers: {
          "x-github-event": "push",
          "x-hub-signature-256": signature,
        },
      });

      expect(response.statusCode).toBe(200);
    });

    it("rejects an invalid signature (wrong HMAC)", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { test: true },
        headers: {
          "x-github-event": "push",
          "x-hub-signature-256":
            "sha256=0000000000000000000000000000000000000000000000000000000000000000",
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("rejects a length-mismatched signature (pre-timingSafeEqual guard)", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { test: true },
        headers: {
          "x-github-event": "push",
          "x-hub-signature-256": "too-short",
        },
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe("format: 'raw'", () => {
    it("accepts a valid signature", async () => {
      const payload = {
        source: "grafana",
        alertName: "test",
        severity: "info",
        summary: "test",
      };
      const payloadStr = JSON.stringify(payload);
      const signature = createHmac("sha256", secret).update(payloadStr).digest("hex");

      const response = await app.inject({
        method: "POST",
        url: "/v1/webhooks/remediation",
        payload: payloadStr,
        headers: {
          "x-remediation-signature": signature,
          "content-type": "application/json",
        },
      });

      expect(response.statusCode).toBe(200);
    });

    it("rejects an invalid signature", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/webhooks/remediation",
        payload: { source: "grafana", alertName: "test", severity: "critical", summary: "test" },
        headers: {
          "x-remediation-signature":
            "0000000000000000000000000000000000000000000000000000000000000000",
          "content-type": "application/json",
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("rejects a length-mismatched signature", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/webhooks/remediation",
        payload: { source: "grafana", alertName: "test", severity: "critical", summary: "test" },
        headers: {
          "x-remediation-signature": "too-short",
          "content-type": "application/json",
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("rejects a multi-byte UTF-8 signature with matching UTF-16 length with 401 (no RangeError)", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/v1/webhooks/remediation",
        payload: { source: "grafana", alertName: "test", severity: "critical", summary: "test" },
        headers: {
          "x-remediation-signature": "é".repeat(64),
          "content-type": "application/json",
        },
      });

      expect(response.statusCode).toBe(401);
    });
  });
});

describe("createVerifiedBodyPreHandler (direct unit tests)", () => {
  const secretEnv = "TEST_DIRECT_WEBHOOK_SECRET";
  const header = "x-test-signature";

  function createMockRequest(headers: Record<string, string> = {}): FastifyRequest {
    return {
      headers,
      log: { warn: vi.fn() },
    } as unknown as FastifyRequest;
  }

  function createMockReply(): FastifyReply & { send: ReturnType<typeof vi.fn> } {
    const send = vi.fn();
    const reply = { code: vi.fn(), send } as unknown as FastifyReply & {
      send: ReturnType<typeof vi.fn>;
    };
    (reply.code as ReturnType<typeof vi.fn>).mockReturnValue(reply);
    return reply;
  }

  function invokePreHandler(
    preHandler: ReturnType<typeof createVerifiedBodyPreHandler>,
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const fn = preHandler as unknown as (req: FastifyRequest, res: FastifyReply) => Promise<void>;
    return fn(request, reply);
  }

  afterEach(() => {
    delete process.env[secretEnv];
  });

  it("rejects with 401 'Webhook secret not configured' when the secret env var is unset", async () => {
    delete process.env[secretEnv];
    const preHandler = createVerifiedBodyPreHandler({ header, secretEnv, format: "sha256=" });
    const request = createMockRequest({ [header]: "sha256=anything" });
    const reply = createMockReply();

    await invokePreHandler(preHandler, request, reply);

    expect(reply.code).toHaveBeenCalledWith(401);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401, detail: "Webhook secret not configured" })
    );
  });

  it("rejects with 401 'Missing webhook signature' when the signature header is absent", async () => {
    process.env[secretEnv] = "test-secret";
    const preHandler = createVerifiedBodyPreHandler({ header, secretEnv, format: "sha256=" });
    const request = createMockRequest({});
    const reply = createMockReply();

    await invokePreHandler(preHandler, request, reply);

    expect(reply.code).toHaveBeenCalledWith(401);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401, detail: "Missing webhook signature" })
    );
  });

  it("rejects with 401 'Missing raw body' when the raw-body capture hook never ran", async () => {
    process.env[secretEnv] = "test-secret";
    const preHandler = createVerifiedBodyPreHandler({ header, secretEnv, format: "sha256=" });
    const request = createMockRequest({ [header]: "sha256=anything" });
    const reply = createMockReply();

    await invokePreHandler(preHandler, request, reply);

    expect(reply.code).toHaveBeenCalledWith(401);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401, detail: "Missing raw body" })
    );
  });

  it("rejects a non-string (duplicate array) signature header with 401 without throwing", async () => {
    process.env[secretEnv] = "test-secret";
    const preHandler = createVerifiedBodyPreHandler({ header, secretEnv, format: "sha256=" });
    const request = {
      headers: { [header]: ["sig1", "sig2"] },
      log: { warn: vi.fn() },
    } as unknown as FastifyRequest;
    const reply = createMockReply();

    await invokePreHandler(preHandler, request, reply);

    expect(reply.code).toHaveBeenCalledWith(401);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401, detail: "Invalid webhook signature" })
    );
  });
});
