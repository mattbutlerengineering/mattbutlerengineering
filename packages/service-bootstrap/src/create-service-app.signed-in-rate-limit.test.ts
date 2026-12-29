import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { createServiceApp } from "./create-service-app.js";

const VENUE_ADDRESS = "10.0.0.1";

/**
 * Every tablet in a restaurant reaches a service from one address (#14755), so
 * a signed-in person has their own allowance and only visitors share one.
 */
describe("the global rate limit for signed-in people", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.stubEnv("AUTH_AUTHORITY", "https://test.auth0.com");
    vi.stubEnv("AUTH_AUDIENCE", "https://api.test.com");
    app = await createServiceApp(
      {
        swagger: { title: "t", description: "t", serverUrl: "http://localhost:3000" },
        wrapAuthVerifier: () => async (token) => ({ sub: `auth0|${token.split(".")[1]}` }),
      },
      { logger: false }
    );
    app.get("/thing", async () => ({ ok: true }));
    app.post("/book", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async () => ({
      ok: true,
    }));
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  const get = (name?: string) =>
    app.inject({
      method: "GET",
      url: "/thing",
      remoteAddress: VENUE_ADDRESS,
      headers: name ? { authorization: `Bearer header.${name}.signature` } : {},
    });

  const send = async (count: number, name?: string) => {
    const codes: number[] = [];
    for (let i = 0; i < count; i += 1) codes.push((await get(name)).statusCode);
    return codes;
  };

  it("lets one shared login run seven screens that each open a page", async () => {
    expect(new Set(await send(7 * 25, "host"))).toEqual(new Set([200]));
  });

  it("counts each person apart, whatever address they share", async () => {
    await send(600, "host");

    expect((await get("host")).statusCode).toBe(429);
    expect((await get("manager")).statusCode).toBe(200);
  });

  it("does not let a forged address use up a person's allowance", async () => {
    for (let i = 0; i < 101; i += 1) {
      await app.inject({
        url: "/thing",
        headers: { "x-forwarded-for": "user:auth0|host" },
      });
    }

    expect((await get("host")).headers["x-ratelimit-remaining"]).toBe("599");
  });

  it("counts a route's own limit per person too", async () => {
    const book = (name: string) =>
      app.inject({
        method: "POST",
        url: "/book",
        remoteAddress: VENUE_ADDRESS,
        headers: { authorization: `Bearer header.${name}.signature` },
      });
    for (let i = 0; i < 20; i += 1) await book("host");

    expect((await book("host")).statusCode).toBe(429);
    expect((await book("manager")).statusCode).toBe(200);
  });

  it("still allows 100 a minute from one address without a sign-in", async () => {
    expect(new Set(await send(100))).toEqual(new Set([200]));
    expect((await get()).statusCode).toBe(429);
    // A visitor who used the address up does not lock the staff out.
    expect((await get("host")).statusCode).toBe(200);
  });
});
