import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { generateManageToken } from "../services/manage-token.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { JobsPort } from "../transitions/ports.js";

/**
 * Pins the `authExcludePaths: ["/public/"]` boundary in app.ts (#12571). A guest
 * manage token reaches /public/ routes as `Authorization: Bearer`, so the JWT
 * hook is skipped there. These tests run the real auth plugin (no
 * `x-auth-bypass`, AUTH_AUTHORITY set) and prove that (a) the manage-token deny
 * paths still deny over a Bearer, (b) look-alike paths stay on the JWT hook, and
 * (c) no route under /public/ depends on a JWT identity.
 */
vi.mock("../services/reservation.js", () => ({
  reservationService: {
    getById: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    cancel: vi.fn(),
  },
}));

vi.mock("../services/venue.js", () => ({
  venueService: { list: vi.fn(), getById: vi.fn(), getBySlug: vi.fn(), getPolicyById: vi.fn() },
  venueGroupService: {},
}));

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));

import { jwtVerify } from "jose";
import { reservationService } from "../services/reservation.js";

const mockReservation = {
  id: "res_1",
  venueId: "venue_1",
  date: "2026-07-10",
  startTime: "2026-07-10T22:00:00.000Z",
  endTime: "2026-07-10T23:30:00.000Z",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: "+1555000111",
  status: "CONFIRMED",
  notes: null,
  guestId: null,
  userId: null,
  tableId: null,
  table: null,
  guest: null,
  createdAt: "2026-06-01T00:00:00Z",
  updatedAt: "2026-06-01T00:00:00Z",
};

function stubNotifications(): never {
  return {
    sendBookingConfirmation: vi.fn().mockResolvedValue(undefined),
    sendBookingReminder: vi.fn().mockResolvedValue(undefined),
    sendBookingModified: vi.fn().mockResolvedValue(undefined),
    sendBookingCancelled: vi.fn().mockResolvedValue(undefined),
    sendWinBack: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationDispatcher as never;
}

function stubJobs(): JobsPort {
  return {
    schedule: vi.fn().mockResolvedValue("job"),
    cancel: vi.fn().mockResolvedValue(false),
  };
}

const MANAGE_URL = "/public/v1/reservations/manage";
const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

describe("/public/ auth exclusion boundary (real auth plugin)", () => {
  let app: FastifyInstance;
  const saved = {
    authority: process.env.AUTH_AUTHORITY,
    audience: process.env.AUTH_AUDIENCE,
  };

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    app = await buildApp({
      logger: false,
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(jwtVerify).mockRejectedValue(new Error("Invalid token"));
    vi.mocked(reservationService.getById).mockResolvedValue(mockReservation as never);
  });

  afterAll(async () => {
    await app.close();
    if (saved.authority === undefined) delete process.env.AUTH_AUTHORITY;
    else process.env.AUTH_AUTHORITY = saved.authority;
    if (saved.audience === undefined) delete process.env.AUTH_AUDIENCE;
    else process.env.AUTH_AUDIENCE = saved.audience;
  });

  describe("Bearer manage-token deny paths", () => {
    it("answers 410 for an expired Bearer", async () => {
      const expiry = Date.now() - 1000;
      const payload = `res_1:jane@example.com:${expiry}`;
      const signature = createHmac("sha256", process.env.MANAGE_TOKEN_SECRET ?? "")
        .update(payload)
        .digest("hex");
      const expired = Buffer.from(`${payload}:${signature}`).toString("base64url");

      const res = await app.inject({ method: "GET", url: MANAGE_URL, headers: bearer(expired) });

      expect(res.statusCode).toBe(410);
      expect(res.json().title).toBe("Token Expired");
      expect(jwtVerify).not.toHaveBeenCalled();
    });

    it("answers 403 for a validly signed Bearer whose email does not match the reservation", async () => {
      const res = await app.inject({
        method: "GET",
        url: MANAGE_URL,
        headers: bearer(generateManageToken("res_1", "attacker@example.com")),
      });

      expect(res.statusCode).toBe(403);
      expect(res.json().title).toBe("Forbidden");
      expect(jwtVerify).not.toHaveBeenCalled();
    });

    it("answers 404 for a Bearer whose reservation was deleted", async () => {
      vi.mocked(reservationService.getById).mockResolvedValue(null as never);

      const res = await app.inject({
        method: "GET",
        url: MANAGE_URL,
        headers: bearer(generateManageToken("res_1", "jane@example.com")),
      });

      expect(res.statusCode).toBe(404);
      expect(jwtVerify).not.toHaveBeenCalled();
    });

    it("answers 409 when a Bearer tries to cancel an already CANCELLED reservation", async () => {
      vi.mocked(reservationService.getById).mockResolvedValue({
        ...mockReservation,
        status: "CANCELLED",
      } as never);

      const res = await app.inject({
        method: "DELETE",
        url: MANAGE_URL,
        headers: bearer(generateManageToken("res_1", "jane@example.com")),
      });

      expect(res.statusCode).toBe(409);
      expect(reservationService.update).not.toHaveBeenCalled();
      expect(jwtVerify).not.toHaveBeenCalled();
    });
  });

  describe("look-alike paths stay behind the JWT hook", () => {
    it("/publicity runs the JWT verifier and answers 401 for a bad Bearer", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/publicity",
        headers: bearer("not.a.jwt"),
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().detail).toBe("Invalid token");
      expect(jwtVerify).toHaveBeenCalled();
    });

    it.each([
      ["/public/../api/v1/reservations"],
      ["//api/v1/reservations"],
      ["/public//../api/v1/reservations"],
      ["/public/%2e%2e/api/v1/reservations"],
    ])("%s never reaches the staff handler without auth", async (url) => {
      const res = await app.inject({ method: "GET", url });

      expect([401, 404]).toContain(res.statusCode);
      expect(reservationService.list).not.toHaveBeenCalled();
    });

    it("a bad Bearer on //api/v1/reservations is rejected by the JWT hook", async () => {
      const res = await app.inject({
        method: "GET",
        url: "//api/v1/reservations",
        headers: bearer("not.a.jwt"),
      });

      expect([401, 404]).toContain(res.statusCode);
      expect(reservationService.list).not.toHaveBeenCalled();
    });
  });

  describe("no route under /public/ depends on a JWT identity", () => {
    const routesDir = join(__dirname);
    const publicRouteKeys = (): string[] =>
      [...app.venueScopes.keys()].filter((key) => key.split(" ")[1]!.startsWith("/public/"));

    it("registers public routes in the route table", () => {
      expect(publicRouteKeys().length).toBeGreaterThan(10);
    });

    it("no public route is a staff route (every /api/ route is outside the exclusion)", () => {
      const leaked = publicRouteKeys().filter((key) => key.includes("/api/"));
      expect(leaked).toEqual([]);
    });

    it("route modules that serve /public/ URLs never read request.user or call requireAuth", () => {
      const publicModules = readdirSync(routesDir)
        .filter((name) => name.endsWith(".ts") && !/\.(test|fixtures[\w-]*)\.ts$/.test(name))
        .filter((name) => {
          if (name.startsWith("public-")) return true; // registered under a /public/ prefix
          const code = readFileSync(join(routesDir, name), "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/^\s*\/\/.*$/gm, "");
          return /["'`]\/public\//.test(code);
        });

      // The sweep must see the known public modules, or the scan proves nothing.
      expect(publicModules).toEqual(
        expect.arrayContaining(["manage-reservation.ts", "public-reservations.ts"])
      );

      const offenders = publicModules.filter((name) => {
        const source = readFileSync(join(routesDir, name), "utf8");
        return /\brequest\.user\b|\breq\.user\b|\brequireAuth\b/.test(source);
      });
      expect(offenders).toEqual([]);
    });
  });
});
