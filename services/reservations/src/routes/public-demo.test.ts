import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { resetDemoSession, startDemoSession } from "../services/demo-session.js";
import { mintDemoSessionToken } from "../services/demo-session-token.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({ jwtVerify: vi.fn(), createRemoteJWKSet: vi.fn(() => vi.fn()) }));

vi.mock("../services/demo-session.js", () => ({
  startDemoSession: vi.fn(),
  resetDemoSession: vi.fn(),
  sweepExpiredDemoSessions: vi.fn(),
}));

const session = {
  token: "mbe_demo_x",
  sessionId: "sess_1",
  venueId: "demo-session-sess_1",
  slug: "demo-sess_1",
  expiresAt: "2027-01-03T00:00:00.000Z",
};
const claims = { sessionId: "sess_1", venueId: "demo-session-sess_1" };

describe("public demo routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://auth.test.invalid/";
    process.env.AUTH_AUDIENCE = "https://api.test.invalid";
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const reset = (authorization?: string) =>
    app.inject({
      method: "POST",
      url: "/public/v1/demo/sessions/reset",
      headers: authorization ? { authorization } : {},
    });

  const bearer = () => `Bearer ${mintDemoSessionToken({ ...claims, exp: Date.now() + 60_000 })}`;

  it("starts a session for an anonymous visitor", async () => {
    vi.mocked(startDemoSession).mockResolvedValueOnce(session);

    const response = await app.inject({ method: "POST", url: "/public/v1/demo/sessions" });

    expect(response.statusCode).toBe(201);
    expect(response.json().data).toEqual(session);
  });

  it("refuses a reset without a demo bearer", async () => {
    expect((await reset()).statusCode).toBe(401);
  });

  it("refuses a reset of a session that has ended", async () => {
    vi.mocked(resetDemoSession).mockResolvedValueOnce(null);

    expect((await reset(bearer())).statusCode).toBe(401);
  });

  it("resets the bearer's own session", async () => {
    vi.mocked(resetDemoSession).mockResolvedValueOnce(session);

    const response = await reset(bearer());

    expect(response.statusCode).toBe(200);
    expect(resetDemoSession).toHaveBeenLastCalledWith(expect.objectContaining(claims));
  });

  it("records an analytics action", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/public/v1/demo/events",
      payload: { action: "demo_start" },
    });

    expect(response.statusCode).toBe(204);
  });
});
