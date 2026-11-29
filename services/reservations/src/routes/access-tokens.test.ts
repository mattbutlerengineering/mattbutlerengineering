import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { TooManyAccessTokensError } from "../services/access-token.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";

const URL = "/api/v1/me/tokens";
const BEARER = { authorization: "Bearer token" };

const token = {
  id: "tok-1",
  name: "Claude Desktop",
  prefix: "mbe_pat_abcd",
  createdAt: "2026-11-25T12:00:00.000Z",
  lastUsedAt: null,
  expiresAt: null,
  write: false,
};

const svc = { mint: vi.fn(), list: vi.fn(), revoke: vi.fn() };

/** Signs the next request in as `sub`. */
function signInAs(sub: string): void {
  vi.mocked(jwtVerify).mockResolvedValue({
    payload: {
      sub,
      iss: "https://test.auth0.com/",
      aud: "https://api.example.com",
      permissions: [],
    },
    protectedHeader: { alg: "RS256" },
  } as never);
}

describe("Access token routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app for the file: the token service is an injected mock reset per test,
  // the caller is whoever signInAs names, and perTestClientIp gives each test
  // its own rate-limit bucket.
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false, services: { accessTokenService: svc as never } });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    nextTest();
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("requires authentication", async () => {
    signInAs("auth0|me");
    for (const [method, url] of [
      ["GET", URL],
      ["POST", URL],
      ["DELETE", `${URL}/tok-1`],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        payload: method === "POST" ? { name: "x" } : undefined,
      });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("mints a token for the caller and returns the plaintext once", async () => {
    signInAs("auth0|me");
    svc.mint.mockResolvedValueOnce({ ...token, token: "mbe_pat_secret" });

    const res = await app.inject({
      method: "POST",
      url: URL,
      headers: BEARER,
      payload: { name: "Claude Desktop", expiresInDays: 90 },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().data).toEqual({ ...token, token: "mbe_pat_secret" });
    expect(svc.mint).toHaveBeenCalledWith("auth0|me", {
      name: "Claude Desktop",
      expiresInDays: 90,
    });
  });

  it("passes an opt-in write scope through and returns it (#9778)", async () => {
    signInAs("auth0|me");
    svc.mint.mockResolvedValueOnce({ ...token, write: true, token: "mbe_pat_secret" });

    const res = await app.inject({
      method: "POST",
      url: URL,
      headers: BEARER,
      payload: { name: "Claude Desktop", write: true },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().data.write).toBe(true);
    expect(svc.mint).toHaveBeenCalledWith("auth0|me", { name: "Claude Desktop", write: true });
  });

  it("rejects an expiry beyond one year or a blank name with 400", async () => {
    signInAs("auth0|me");
    for (const payload of [{ name: "x", expiresInDays: 366 }, { name: "" }, {}]) {
      const res = await app.inject({ method: "POST", url: URL, headers: BEARER, payload });
      expect(res.statusCode).toBe(400);
    }
    expect(svc.mint).not.toHaveBeenCalled();
  });

  it("refuses an eleventh active token with a problem detail", async () => {
    signInAs("auth0|me");
    svc.mint.mockRejectedValueOnce(new TooManyAccessTokensError());

    const res = await app.inject({
      method: "POST",
      url: URL,
      headers: BEARER,
      payload: { name: "x" },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      status: 409,
      detail: expect.stringContaining("at most 10"),
    });
  });

  it("lists the caller's tokens", async () => {
    signInAs("auth0|me");
    svc.list.mockResolvedValueOnce([token]);

    const res = await app.inject({ method: "GET", url: URL, headers: BEARER });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([token]);
    expect(svc.list).toHaveBeenCalledWith("auth0|me");
  });

  it("revokes the caller's token with 204", async () => {
    signInAs("auth0|me");
    svc.revoke.mockResolvedValueOnce(true);

    const res = await app.inject({ method: "DELETE", url: `${URL}/tok-1`, headers: BEARER });

    expect(res.statusCode).toBe(204);
    expect(svc.revoke).toHaveBeenCalledWith("auth0|me", "tok-1");
  });

  it("answers 404 for another user's or unknown token", async () => {
    signInAs("auth0|me");
    svc.revoke.mockResolvedValueOnce(false);

    const res = await app.inject({
      method: "DELETE",
      url: `${URL}/someone-elses`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(404);
  });

  // Wire-contract pins for the move onto typed endpoint definitions (#9657):
  // exact bodies, so a serializer or status change cannot pass unnoticed.
  describe("wire contract", () => {
    it("drops fields outside the token allowlist when listing and minting", async () => {
      signInAs("auth0|me");
      svc.list.mockResolvedValueOnce([{ ...token, tokenHash: "h", userSub: "auth0|me" }]);
      svc.mint.mockResolvedValueOnce({ ...token, token: "mbe_pat_secret", tokenHash: "h" });

      const listed = await app.inject({ method: "GET", url: URL, headers: BEARER });
      const minted = await app.inject({
        method: "POST",
        url: URL,
        headers: BEARER,
        payload: { name: "x" },
      });

      expect(listed.body).toBe(JSON.stringify({ data: [token] }));
      expect(minted.body).toBe(JSON.stringify({ data: { ...token, token: "mbe_pat_secret" } }));
    });

    it("accepts an unknown body key and passes it to the service", async () => {
      signInAs("auth0|me");
      svc.mint.mockResolvedValueOnce({ ...token, token: "mbe_pat_secret" });

      const res = await app.inject({
        method: "POST",
        url: URL,
        headers: BEARER,
        payload: { name: "x", extra: 1 },
      });

      expect(res.statusCode).toBe(201);
      expect(svc.mint.mock.calls[0]).toMatchInlineSnapshot(`
        [
          "auth0|me",
          {
            "extra": 1,
            "name": "x",
          },
        ]
      `);
    });

    it("answers the 400 problem body for a missing name", async () => {
      signInAs("auth0|me");

      const res = await app.inject({ method: "POST", url: URL, headers: BEARER, payload: {} });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'name' must have required property 'name'",
          "details": {
            "validation": [
              {
                "instancePath": "",
                "keyword": "required",
                "message": "must have required property 'name'",
                "params": {
                  "missingProperty": "name",
                },
                "schemaPath": "#/required",
              },
            ],
          },
          "instance": "/api/v1/me/tokens",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);
    });

    it("answers the 401 problem body", async () => {
      const res = await app.inject({ method: "GET", url: URL });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "Missing or invalid authorization header",
          "status": 401,
          "title": "Unauthorized",
          "type": "about:blank",
        }
      `);
    });

    it("answers the 409 problem body at the token cap", async () => {
      signInAs("auth0|me");
      svc.mint.mockRejectedValueOnce(new TooManyAccessTokensError());

      const res = await app.inject({
        method: "POST",
        url: URL,
        headers: BEARER,
        payload: { name: "x" },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "You can hold at most 10 active access tokens. Revoke one first.",
          "status": 409,
          "title": "Conflict",
          "type": "about:blank",
        }
      `);
    });

    it("answers the 404 problem body for an unknown token and an empty 204 on revoke", async () => {
      signInAs("auth0|me");
      svc.revoke.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      const missing = await app.inject({ method: "DELETE", url: `${URL}/nope`, headers: BEARER });
      const revoked = await app.inject({ method: "DELETE", url: `${URL}/tok-1`, headers: BEARER });

      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toMatchInlineSnapshot(`
        {
          "detail": "Token not found",
          "status": 404,
          "title": "Not Found",
          "type": "about:blank",
        }
      `);
      expect(revoked.statusCode).toBe(204);
      expect(revoked.body).toBe("");
    });

    it("answers a session caller the 404 problem body on the current-token route", async () => {
      signInAs("auth0|me");

      const res = await app.inject({
        method: "GET",
        url: "/api/v1/me/access-token",
        headers: BEARER,
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "This is not a personal access token.",
          "status": 404,
          "title": "Not Found",
          "type": "about:blank",
        }
      `);
    });
  });
});
