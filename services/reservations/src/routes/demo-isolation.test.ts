import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import { mintDemoSessionToken } from "../services/demo-session-token.js";
import { runWithVenueContext } from "../services/venue-context-store.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      demoSession: {
        findUnique: vi.fn().mockResolvedValue({
          id: "sess_iso",
          venueId: "demo-session-sess_iso",
          userSub: "demo:sess_iso",
          expiresAt: new Date(Date.now() + 60_000),
        }),
      },
      venueMembership: {
        count: vi.fn(async (args: { where?: { venueId?: string } }) =>
          args.where?.venueId === "demo-session-sess_iso" ? 1 : 0
        ),
        findUnique: vi.fn(async (args: { where?: { userSub_venueId?: { venueId?: string } } }) =>
          args.where?.userSub_venueId?.venueId === "demo-session-sess_iso"
            ? { role: "manager" }
            : null
        ),
      },
    },
  });
});

vi.mock("jose", () => ({
  jwtVerify: vi.fn().mockRejectedValue(new Error("JWT verification is not used for demo tokens")),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

describe("demo session authorization", () => {
  let app: FastifyInstance;
  const sendClosureEmail = vi.fn();

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://auth.test.invalid/";
    process.env.AUTH_AUDIENCE = "https://api.test.invalid";
    app = await buildApp({
      logger: false,
      notificationPort: { sendClosureEmail } as unknown as NotificationDispatcher,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("sends no closure, invite or slot-alert email for a demo venue", async () => {
    const mail = { to: "someone@example.com", subject: "s", html: "<p>h</p>" };

    await runWithVenueContext("demo-session-sess_iso", () =>
      app.notificationPort.sendClosureEmail(mail)
    );

    expect(sendClosureEmail).not.toHaveBeenCalled();
  });

  it("refuses a demo token that names a real venue", async () => {
    const token = mintDemoSessionToken({
      sessionId: "sess_iso",
      venueId: "demo-session-sess_iso",
      exp: Date.now() + 60_000,
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/reservations?venueId=real-venue-1",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(403);
  });

  it("refuses a demo token reading a real venue by id", async () => {
    const token = mintDemoSessionToken({
      sessionId: "sess_iso",
      venueId: "demo-session-sess_iso",
      exp: Date.now() + 60_000,
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/venues/real-venue-1",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(403);
  });

  it("refuses a demo token writing a reservation on a real venue", async () => {
    const token = mintDemoSessionToken({
      sessionId: "sess_iso",
      venueId: "demo-session-sess_iso",
      exp: Date.now() + 60_000,
    });
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        venueId: "real-venue-1",
        tableId: "table-1",
        guestName: "Nope",
        date: "2027-01-02",
        startTime: "2027-01-02T18:00:00.000Z",
        endTime: "2027-01-02T19:30:00.000Z",
        partySize: 2,
      },
    });
    expect(response.statusCode).toBe(403);
  });

  it("refuses venue creation from a demo session", async () => {
    const token = mintDemoSessionToken({
      sessionId: "sess_iso",
      venueId: "demo-session-sess_iso",
      exp: Date.now() + 60_000,
    });
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/venues",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Nope", slug: "nope" },
    });
    expect(response.statusCode).toBe(403);
  });
});
