import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
import type * as SafeFetchModule from "../lib/safe-fetch.js";
import { SafeFetchError } from "../lib/safe-fetch.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

const safeFetchPage = vi.hoisted(() => vi.fn());
vi.mock("../lib/safe-fetch.js", async () => ({
  ...(await vi.importActual<typeof SafeFetchModule>("../lib/safe-fetch.js")),
  safeFetchPage,
}));

import { jwtVerify } from "jose";

const URL_OK = "/api/v1/venues/venue-1/theme/extract";
const BEARER = { authorization: "Bearer token" };
const post = (app: FastifyInstance, payload: unknown, url = URL_OK, headers: object = BEARER) =>
  app.inject({ method: "POST", url, headers: headers as never, payload: payload as never });

let userSeq = 0;

describe("POST /api/v1/venues/:id/theme/extract", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  let nextTest: () => void;
  let member: VenueMembershipLookup = async () => true;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({ logger: false, venueMembershipLookup: (...a) => member(...a) });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    nextTest();
    member = async () => true;
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: {
        sub: `auth0|u${++userSeq}`,
        iss: "https://test.auth0.com/",
        aud: "https://api.example.com",
        permissions: [],
      },
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  afterEach(() => vi.resetAllMocks());

  it("401 without a token", async () => {
    const res = await post(app, { url: "https://example.com" }, URL_OK, {});
    expect(res.statusCode).toBe(401);
    expect(safeFetchPage).not.toHaveBeenCalled();
  });

  it("403 for a user who is not a member of that venue", async () => {
    member = async () => false;
    const res = await post(app, { url: "https://example.com" });
    expect(res.statusCode).toBe(403);
    expect(safeFetchPage).not.toHaveBeenCalled();
  });

  it("400 for a bad URL", async () => {
    const res = await post(app, { url: "not a url" });
    expect(res.statusCode).toBe(400);
  });

  it("422 with a friendly detail when the fetcher blocks the URL", async () => {
    safeFetchPage.mockRejectedValueOnce(new SafeFetchError("blocked", "10.0.0.1 is private"));
    const res = await post(app, { url: "https://internal.example.com" });
    expect(res.statusCode).toBe(422);
    expect(res.body).not.toContain("10.0.0.1");
  });

  it("422 when the site is unreachable", async () => {
    safeFetchPage.mockRejectedValueOnce(new SafeFetchError("unreachable"));
    const res = await post(app, { url: "https://example.com" });
    expect(res.statusCode).toBe(422);
  });

  it("200 with ranked candidates, and an empty list for a bare page", async () => {
    safeFetchPage.mockResolvedValueOnce({
      finalUrl: "https://example.com/",
      html: '<meta name="theme-color" content="#0a7f5a">',
      stylesheets: [],
    });
    const res = await post(app, { url: "https://example.com" });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.colors[0]).toEqual({ hex: "#0a7f5a", source: "theme-color" });

    safeFetchPage.mockResolvedValueOnce({
      finalUrl: "https://example.com/",
      html: "<html></html>",
      stylesheets: [],
    });
    const bare = await post(app, { url: "https://example.com" });
    expect(bare.statusCode).toBe(200);
    expect(bare.json().data).toEqual({ colors: [], fonts: [], logos: [] });
  });

  it("429 once the per-user cap is spent", async () => {
    safeFetchPage.mockResolvedValue({
      finalUrl: "https://example.com/",
      html: "",
      stylesheets: [],
    });
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await post(app, { url: "https://example.com" })).statusCode);
    }
    expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(codes[5]).toBe(429);
  });
});
