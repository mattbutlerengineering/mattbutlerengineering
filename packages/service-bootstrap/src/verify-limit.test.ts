import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { requireAuth, VerifierUnavailableError } from "@mbe/auth/fastify";
import { createServiceApp } from "./create-service-app.js";

const VALID_JWT = "header.valid.signature";
const EXPIRED_JWT = "header.expired.signature";

const VALID_PAT = "mbe_pat_valid";
const UNCHECKED_JWT = "header.unchecked.signature";

const verify = vi.fn(async (token: string) => {
  if (token === VALID_JWT || token === VALID_PAT) return { sub: "auth0|me" };
  if (token === EXPIRED_JWT) {
    throw Object.assign(new Error("expired"), { code: "ERR_JWT_EXPIRED" });
  }
  if (token === UNCHECKED_JWT) throw new VerifierUnavailableError();
  throw new Error("Invalid token");
});

/** The failed-verification budget of the auth hook, over a real service app. */
describe("failed token verification limit", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.stubEnv("AUTH_AUTHORITY", "https://test.auth0.com");
    vi.stubEnv("AUTH_AUDIENCE", "https://api.test.com");
    verify.mockClear();
    app = await createServiceApp(
      {
        swagger: { title: "t", description: "t", serverUrl: "http://localhost:3000" },
        wrapAuthVerifier: () => verify,
      },
      { logger: false }
    );
    app.get("/thing", { preHandler: requireAuth }, async () => ({ ok: true }));
    app.get("/open", async () => ({ ok: true }));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  const get = (token: string, remoteAddress = "10.0.0.1") =>
    app.inject({
      method: "GET",
      url: "/thing",
      remoteAddress,
      headers: { authorization: `Bearer ${token}` },
    });

  const fail = async (count: number, token: (i: number) => string) => {
    const codes: number[] = [];
    for (let i = 0; i < count; i++) codes.push((await get(token(i))).statusCode);
    return codes;
  };

  const badJwt = (i: number) => `header.bad${i}.signature`;

  it("stops verifying an IP's tokens after 10 failures in a minute", async () => {
    const codes = await fail(15, badJwt);

    expect(codes).toEqual([...Array(10).fill(401), ...Array(5).fill(429)]);
    expect(verify).toHaveBeenCalledTimes(10);
  });

  it("leaves other IPs alone", async () => {
    await fail(15, badJwt);

    expect((await get(VALID_JWT, "10.0.0.2")).statusCode).toBe(200);
  });

  it("never counts a token that could not be checked", async () => {
    const codes = await fail(15, () => UNCHECKED_JWT);

    expect(codes).toEqual(Array(15).fill(503));
    expect((await get(VALID_JWT)).statusCode).toBe(200);
  });

  it("never counts successful verifications", async () => {
    const codes = await fail(50, () => VALID_JWT);

    expect(codes).toEqual(Array(50).fill(200));
  });

  it("does not count an expired token, whose signature was good", async () => {
    await fail(20, () => EXPIRED_JWT);

    expect((await get(VALID_JWT)).statusCode).toBe(200);
  });

  it("keeps opaque-token failures from blocking JWTs sent from the same IP", async () => {
    await fail(110, (i) => `mbe_pat_made_up_${i}`);

    expect((await get(VALID_JWT)).statusCode).toBe(200);
    expect((await get("mbe_pat_one_more")).statusCode).toBe(429);
  });

  it("also refuses a good JWT from an IP that has used up its budget", async () => {
    await fail(10, badJwt);

    expect((await get(VALID_JWT)).statusCode).toBe(429);
  });

  it("never counts a prefixed token as a JWT, whatever its shape", async () => {
    await fail(15, (i) => `mbe_pat_a.b.c${i}`);

    expect((await get(VALID_JWT)).statusCode).toBe(200);
  });

  it("verifies no more than 100 of the opaque tokens an IP sends at once", async () => {
    const responses = await Promise.all(
      Array.from({ length: 150 }, (_, i) => get(`mbe_pat_made_up_${i}`))
    );

    const codes = responses.map((r) => r.statusCode);
    expect(verify).toHaveBeenCalledTimes(100);
    expect(codes.filter((c) => c === 429)).toHaveLength(50);
  });

  it("gives the slot back when an opaque token verifies", async () => {
    await Promise.all(Array.from({ length: 60 }, () => get(VALID_PAT)));

    const codes = await fail(100, (i) => `mbe_pat_made_up_${i}`);

    expect(codes).toEqual(Array(100).fill(401));
  });

  it("does not throttle JWTs verified at the same time", async () => {
    const responses = await Promise.all(Array.from({ length: 50 }, () => get(VALID_JWT)));

    expect(responses.map((r) => r.statusCode)).toEqual(Array(50).fill(200));
  });

  it("does not charge rejected tokens to the global per-IP bucket", async () => {
    await fail(9, badJwt);

    // Signed-in people are counted apart, so read the address's own allowance.
    const res = await app.inject({ url: "/open", remoteAddress: "10.0.0.1" });

    expect(res.headers["x-ratelimit-remaining"]).toBe("99");
  });
});
