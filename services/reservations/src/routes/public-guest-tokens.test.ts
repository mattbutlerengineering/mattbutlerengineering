import { Writable } from "node:stream";
import { createHmac } from "node:crypto";
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { GuestAgentToken, GuestAgentTokenListItem, MintedGuestAgentToken } from "@mbe/types";
import { buildApp } from "../app.js";
import { emailedManageToken, generateManageToken } from "../services/manage-token.js";
import {
  GuestAgentGuestNotFoundError,
  TooManyGuestAgentTokensError,
  hashGuestAgentToken,
} from "../services/guest-agent-token.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { JobsPort } from "../transitions/ports.js";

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
  resolveVenueId: vi.fn(),
}));

import { jwtVerify } from "jose";
import { reservationService } from "../services/reservation.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { venueService } from "../services/venue.js";

const INTERNAL_SECRET = "test-internal-service-secret";
const RAW_GUEST_TOKEN = "mbe_gat_supersecretplaintextvalue1234567890abcd";

const baseToken: GuestAgentToken = {
  id: "gat_1",
  venueId: "venue_1",
  guestId: "guest_1",
  prefix: "mbe_gat_supe",
  label: "My Dining Assistant",
  maxPartySize: 4,
  maxDepositCents: 10_000,
  shareDietary: true,
  allowCancel: false,
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  createdAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z",
};

const baseReservation = {
  id: "res_1",
  venueId: "venue_1",
  date: "2026-12-30",
  startTime: "2026-12-30T19:00:00.000Z",
  endTime: "2026-12-30T21:00:00.000Z",
  partySize: 2,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: "+1555000111",
  status: "CONFIRMED",
  notes: null,
  guestId: "guest_1",
  userId: null,
  tableId: null,
  table: null,
  guest: null,
  createdAt: "2026-12-24T00:00:00.000Z",
  updatedAt: "2026-12-24T00:00:00.000Z",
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

function expiredManageToken(reservationId: string, guestEmail: string): string {
  const expiry = Date.now() - 1000;
  const payload = `${reservationId}:${guestEmail}:${expiry}`;
  const signature = createHmac("sha256", process.env.MANAGE_TOKEN_SECRET ?? "")
    .update(payload)
    .digest("hex");
  return Buffer.from(`${payload}:${signature}`).toString("base64url");
}

function createFakeGuestAgentTokenService() {
  return {
    mint: vi.fn(),
    list: vi.fn(),
    verify: vi.fn(),
    revoke: vi.fn(),
    recordAudit: vi.fn(),
    recordAuditStatus: vi.fn(),
  };
}

describe("public guest-token management API & internal verifier", () => {
  let app: FastifyInstance;
  let guestTokens: ReturnType<typeof createFakeGuestAgentTokenService>;
  const getGuest = vi.fn();
  const linkedGuest = { id: "guest_1", venueId: "venue_1", email: "jane@example.com" };
  let logChunks: string[];
  const savedEnv = {
    authority: process.env.AUTH_AUTHORITY,
    audience: process.env.AUTH_AUDIENCE,
    internalSecret: process.env.INTERNAL_SERVICE_TOKEN,
  };

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_SECRET;
    logChunks = [];
    const logStream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(chunk.toString("utf8"));
        callback();
      },
    });
    guestTokens = createFakeGuestAgentTokenService();
    app = await buildApp({
      logger: { level: "info", stream: logStream },
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
      services: {
        guestAgentTokenService: guestTokens as never,
        guestService: { getById: getGuest } as never,
      },
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    guestTokens.mint.mockReset();
    guestTokens.list.mockReset();
    guestTokens.verify.mockReset();
    guestTokens.revoke.mockReset();
    vi.mocked(resolveVenueId).mockReset();
    vi.mocked(reservationService.getById).mockReset();
    logChunks.length = 0;
    getGuest.mockReset().mockResolvedValue(linkedGuest);
    process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_SECRET;
    vi.mocked(jwtVerify).mockRejectedValue(new Error("Invalid token"));
    vi.mocked(resolveVenueId).mockResolvedValue("venue_1");
    vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);
    vi.mocked(venueService.getById).mockResolvedValue({
      id: "venue_1",
      slug: "the-oak-table",
    } as never);
  });

  afterAll(async () => {
    await app.close();
    if (savedEnv.authority === undefined) delete process.env.AUTH_AUTHORITY;
    else process.env.AUTH_AUTHORITY = savedEnv.authority;
    if (savedEnv.audience === undefined) delete process.env.AUTH_AUDIENCE;
    else process.env.AUTH_AUDIENCE = savedEnv.audience;
    if (savedEnv.internalSecret === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = savedEnv.internalSecret;
  });

  const validToken = () => emailedManageToken(generateManageToken("res_1", "jane@example.com"));

  describe("the manage token email must be the linked guest record's own", () => {
    const base = () => `/public/manage/${validToken()}/agent-tokens`;
    const routes = [
      {
        name: "mint",
        request: () => ({
          method: "POST" as const,
          url: base(),
          payload: {
            label: "My Dining Assistant",
            maxPartySize: 4,
            maxDepositCents: 10_000,
            shareDietary: true,
            allowCancel: false,
          },
        }),
      },
      { name: "list", request: () => ({ method: "GET" as const, url: base() }) },
      {
        name: "revoke",
        request: () => ({ method: "DELETE" as const, url: `${base()}/gat_1` }),
      },
    ];

    describe.each(routes)("$name", ({ request }) => {
      it.each([
        ["another email", { ...linkedGuest, email: "other@example.com" }],
        ["no email", { ...linkedGuest, email: null }],
        ["another venue", { ...linkedGuest, venueId: "venue_2" }],
        ["no record", null],
      ])(
        "answers as if there were no profile when the linked record has %s",
        async (_label, record) => {
          getGuest.mockResolvedValue(record);

          const response = await app.inject(request());

          expect(response.statusCode).toBe(400);
          expect(response.json().code).toBe("GUEST_PROFILE_REQUIRED");
          expect(getGuest).toHaveBeenCalledWith("guest_1");
          expect(guestTokens.mint).not.toHaveBeenCalled();
          expect(guestTokens.list).not.toHaveBeenCalled();
          expect(guestTokens.revoke).not.toHaveBeenCalled();
        }
      );
    });

    it("ignores letter case", async () => {
      getGuest.mockResolvedValue({ ...linkedGuest, email: "Jane@Example.com" });
      guestTokens.list.mockResolvedValue([]);

      const response = await app.inject({ method: "GET", url: base() });

      expect(response.statusCode).toBe(200);
    });
  });

  describe("POST /public/manage/:token/agent-tokens", () => {
    const mintBody = {
      label: "My Dining Assistant",
      maxPartySize: 4,
      maxDepositCents: 10_000,
      shareDietary: true,
      allowCancel: false,
    };

    it("mints a scoped token for the reservation's linked guest and returns plaintext once", async () => {
      const minted: MintedGuestAgentToken = { ...baseToken, token: RAW_GUEST_TOKEN };
      guestTokens.mint.mockResolvedValueOnce(minted);

      const res = await app.inject({
        method: "POST",
        url: `/public/manage/${validToken()}/agent-tokens`,
        remoteAddress: "10.0.1.1",
        payload: mintBody,
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ data: minted });
      expect(guestTokens.mint).toHaveBeenCalledWith("venue_1", "guest_1", mintBody);
      expect(jwtVerify).not.toHaveBeenCalled();
      expect(logChunks.join("")).not.toContain(RAW_GUEST_TOKEN);
    });

    it("answers a link that was not opened from an email as if there were no profile", async () => {
      const ask = async (token: string) => {
        const response = await app.inject({
          method: "GET",
          url: `/public/manage/${token}/agent-tokens`,
        });
        const { instance: _, ...problem } = response.json();
        return problem;
      };
      vi.mocked(reservationService.getById).mockResolvedValueOnce({
        ...baseReservation,
        guestId: null,
      } as never);
      const noProfile = await ask(validToken());

      expect(noProfile).toMatchObject({ status: 400, code: "GUEST_PROFILE_REQUIRED" });
      expect(await ask(generateManageToken("res_1", "jane@example.com"))).toEqual(noProfile);
    });

    it("rejects an invalid manage token with 401", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/public/manage/not-a-valid-token/agent-tokens",
        remoteAddress: "10.0.1.2",
        payload: mintBody,
      });

      expect(res.statusCode).toBe(401);
      expect(guestTokens.mint).not.toHaveBeenCalled();
    });

    it("rejects an expired manage token with 410", async () => {
      const res = await app.inject({
        method: "POST",
        url: `/public/manage/${expiredManageToken("res_1", "jane@example.com")}/agent-tokens`,
        remoteAddress: "10.0.1.3",
        payload: mintBody,
      });

      expect(res.statusCode).toBe(410);
      expect(guestTokens.mint).not.toHaveBeenCalled();
    });

    it("rejects a mismatched manage token email with 403", async () => {
      const res = await app.inject({
        method: "POST",
        url: `/public/manage/${emailedManageToken(generateManageToken("res_1", "other@example.com"))}/agent-tokens`,
        remoteAddress: "10.0.1.4",
        payload: mintBody,
      });

      expect(res.statusCode).toBe(403);
      expect(guestTokens.mint).not.toHaveBeenCalled();
    });

    it("returns 400 RFC 7807 when reservation has guestId === null", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce({
        ...baseReservation,
        guestId: null,
      } as never);

      const res = await app.inject({
        method: "POST",
        url: `/public/manage/${validToken()}/agent-tokens`,
        remoteAddress: "10.0.1.5",
        payload: mintBody,
      });

      expect(res.statusCode).toBe(400);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(res.json()).toMatchObject({
        status: 400,
        title: "Guest Profile Required",
        code: "GUEST_PROFILE_REQUIRED",
      });
      expect(guestTokens.mint).not.toHaveBeenCalled();
    });

    it("returns 404 when the reservation no longer exists", async () => {
      vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

      const res = await app.inject({
        method: "POST",
        url: `/public/manage/${validToken()}/agent-tokens`,
        remoteAddress: "10.0.1.6",
        payload: mintBody,
      });

      expect(res.statusCode).toBe(404);
      expect(guestTokens.mint).not.toHaveBeenCalled();
    });

    it("maps TooManyGuestAgentTokensError to 409 and GuestAgentGuestNotFoundError to 404", async () => {
      guestTokens.mint.mockRejectedValueOnce(new TooManyGuestAgentTokensError());
      const conflict = await app.inject({
        method: "POST",
        url: `/public/manage/${validToken()}/agent-tokens`,
        remoteAddress: "10.0.1.7",
        payload: mintBody,
      });
      expect(conflict.statusCode).toBe(409);

      guestTokens.mint.mockRejectedValueOnce(new GuestAgentGuestNotFoundError());
      const missing = await app.inject({
        method: "POST",
        url: `/public/manage/${validToken()}/agent-tokens`,
        remoteAddress: "10.0.1.8",
        payload: mintBody,
      });
      expect(missing.statusCode).toBe(404);
    });

    it("enforces per-guest rate limits even across rotating client IPs", async () => {
      vi.mocked(reservationService.getById).mockResolvedValue({
        ...baseReservation,
        guestId: "guest_rate_limited",
      } as never);
      guestTokens.mint.mockResolvedValue({
        ...baseToken,
        guestId: "guest_rate_limited",
        token: RAW_GUEST_TOKEN,
      });

      const codes: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await app.inject({
          method: "POST",
          url: `/public/manage/${validToken()}/agent-tokens`,
          remoteAddress: `10.1.0.${i + 1}`,
          payload: mintBody,
        });
        codes.push(res.statusCode);
      }

      expect(codes.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
      expect(codes[5]).toBe(429);
    });
  });

  describe("GET /public/manage/:token/agent-tokens", () => {
    it("lists active and revoked token metadata with auditCount and never leaks hash or plaintext", async () => {
      const items: GuestAgentTokenListItem[] = [
        { ...baseToken, auditCount: 7 },
        {
          ...baseToken,
          id: "gat_2",
          prefix: "mbe_gat_oldd",
          revokedAt: "2026-12-25T01:00:00.000Z",
          auditCount: 0,
        },
      ];
      guestTokens.list.mockResolvedValueOnce(items);

      const res = await app.inject({
        method: "GET",
        url: `/public/manage/${validToken()}/agent-tokens`,
        remoteAddress: "10.0.2.1",
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: items });
      expect(guestTokens.list).toHaveBeenCalledWith("venue_1", "guest_1");
      expect(res.body).not.toContain("tokenHash");
      expect(res.body).not.toContain(RAW_GUEST_TOKEN);
    });

    it("returns 400 when reservation has guestId === null", async () => {
      vi.mocked(reservationService.getById).mockResolvedValueOnce({
        ...baseReservation,
        guestId: null,
      } as never);

      const res = await app.inject({
        method: "GET",
        url: `/public/manage/${validToken()}/agent-tokens`,
        remoteAddress: "10.0.2.2",
      });

      expect(res.statusCode).toBe(400);
      expect(guestTokens.list).not.toHaveBeenCalled();
    });
  });

  describe("DELETE /public/manage/:token/agent-tokens/:id", () => {
    it("revokes a token owned by the guest and answers 204", async () => {
      guestTokens.revoke.mockResolvedValueOnce(true);

      const res = await app.inject({
        method: "DELETE",
        url: `/public/manage/${validToken()}/agent-tokens/gat_1`,
        remoteAddress: "10.0.3.1",
      });

      expect(res.statusCode).toBe(204);
      expect(guestTokens.revoke).toHaveBeenCalledWith("venue_1", "guest_1", "gat_1");
    });

    it("answers 404 when attempting to revoke another guest's token ID", async () => {
      guestTokens.revoke.mockResolvedValueOnce(false);

      const res = await app.inject({
        method: "DELETE",
        url: `/public/manage/${validToken()}/agent-tokens/gat_other_guest`,
        remoteAddress: "10.0.3.2",
      });

      expect(res.statusCode).toBe(404);
      expect(guestTokens.revoke).toHaveBeenCalledWith("venue_1", "guest_1", "gat_other_guest");
    });
  });

  describe("POST /api/v1/internal/guest-agent-tokens/verify", () => {
    const verify = (headers: Record<string, string>, ip = "10.0.4.1") =>
      app.inject({
        method: "POST",
        url: "/api/v1/internal/guest-agent-tokens/verify",
        remoteAddress: ip,
        headers,
      });

    it("validates a live guest token into { tokenId, venueId, venueSlug, guestId, prefix, label, scopes }", async () => {
      guestTokens.verify.mockResolvedValueOnce({ ok: true, token: baseToken });

      const res = await verify(
        {
          "x-internal-service-token": INTERNAL_SECRET,
          authorization: `Bearer ${RAW_GUEST_TOKEN}`,
        },
        "10.0.4.1"
      );

      expect(res.statusCode).toBe(200);
      expect(resolveVenueId).toHaveBeenCalledWith(
        "guest_agent_token_hash",
        hashGuestAgentToken(RAW_GUEST_TOKEN)
      );
      expect(guestTokens.verify).toHaveBeenCalledWith("venue_1", RAW_GUEST_TOKEN);
      expect(res.json()).toEqual({
        data: {
          tokenId: "gat_1",
          venueId: "venue_1",
          venueSlug: "the-oak-table",
          guestId: "guest_1",
          prefix: "mbe_gat_supe",
          label: "My Dining Assistant",
          scopes: {
            maxPartySize: 4,
            maxDepositCents: 10_000,
            shareDietary: true,
            allowCancel: false,
          },
        },
      });
      expect(jwtVerify).not.toHaveBeenCalled();
      expect(res.body).not.toContain(RAW_GUEST_TOKEN);
      expect(logChunks.join("")).not.toContain(RAW_GUEST_TOKEN);
    });

    it("rate limits each guest token separately, not the agent service's IP", async () => {
      guestTokens.verify.mockResolvedValue({ ok: true, token: baseToken });
      const busyToken = `${RAW_GUEST_TOKEN}busy`;
      const as = (token: string) => ({
        "x-internal-service-token": INTERNAL_SECRET,
        authorization: `Bearer ${token}`,
      });
      for (let i = 0; i < 60; i += 1) await verify(as(busyToken), "10.0.5.1");

      const busy = await verify(as(busyToken), "10.0.5.1");
      const other = await verify(as(`${RAW_GUEST_TOKEN}other`), "10.0.5.1");

      expect(busy.statusCode).toBe(429);
      expect(other.statusCode).toBe(200);
    });

    it("keeps callers without the service secret in one IP bucket across rotating tokens", async () => {
      const untrusted = (token: string) => ({
        "x-internal-service-token": "wrong-secret",
        authorization: `Bearer ${token}`,
      });

      const first = await verify(untrusted(RAW_GUEST_TOKEN), "10.0.5.2");
      const second = await verify(untrusted(`${RAW_GUEST_TOKEN}x`), "10.0.5.2");

      expect(first.headers["x-ratelimit-remaining"]).toBe("59");
      expect(second.headers["x-ratelimit-remaining"]).toBe("58");
    });

    it("fails closed with 503 when INTERNAL_SERVICE_TOKEN is unset", async () => {
      delete process.env.INTERNAL_SERVICE_TOKEN;

      const res = await verify(
        {
          "x-internal-service-token": INTERNAL_SECRET,
          authorization: `Bearer ${RAW_GUEST_TOKEN}`,
        },
        "10.0.4.2"
      );

      expect(res.statusCode).toBe(503);
      expect(guestTokens.verify).not.toHaveBeenCalled();
    });

    it("rejects missing or wrong x-internal-service-token with 401", async () => {
      const missing = await verify({ authorization: `Bearer ${RAW_GUEST_TOKEN}` }, "10.0.4.3");
      const wrong = await verify(
        {
          "x-internal-service-token": "wrong-secret",
          authorization: `Bearer ${RAW_GUEST_TOKEN}`,
        },
        "10.0.4.4"
      );

      expect(missing.statusCode).toBe(401);
      expect(wrong.statusCode).toBe(401);
      expect(guestTokens.verify).not.toHaveBeenCalled();
    });

    it("rejects staff PATs (mbe_pat_...) without touching the database", async () => {
      const res = await verify(
        {
          "x-internal-service-token": INTERNAL_SECRET,
          authorization: "Bearer mbe_pat_stafftoken1234567890",
        },
        "10.0.4.5"
      );

      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe("INVALID_PREFIX");
      expect(resolveVenueId).not.toHaveBeenCalled();
      expect(guestTokens.verify).not.toHaveBeenCalled();
    });

    it.each(["REVOKED", "EXPIRED", "NOT_FOUND"] as const)(
      "rejects %s guest tokens cleanly with 401",
      async (reason) => {
        guestTokens.verify.mockResolvedValueOnce({ ok: false, reason });

        const res = await verify(
          {
            "x-internal-service-token": INTERNAL_SECRET,
            authorization: `Bearer ${RAW_GUEST_TOKEN}`,
          },
          `10.0.4.${10 + reason.length}`
        );

        expect(res.statusCode).toBe(401);
        expect(res.json().code).toBe(reason);
        expect(res.body).not.toContain(RAW_GUEST_TOKEN);
      }
    );

    it("returns 401 when token hash resolves to no venue", async () => {
      vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

      const res = await verify(
        {
          "x-internal-service-token": INTERNAL_SECRET,
          authorization: `Bearer ${RAW_GUEST_TOKEN}`,
        },
        "10.0.4.25"
      );

      expect(res.statusCode).toBe(401);
      expect(guestTokens.verify).not.toHaveBeenCalled();
    });
  });

  describe("log redaction", () => {
    it("redacts raw mbe_gat_ tokens in headers, bodies, errors, and messages", () => {
      app.log.info(
        {
          headers: {
            authorization: `Bearer ${RAW_GUEST_TOKEN}`,
            "x-internal-service-token": INTERNAL_SECRET,
          },
          body: { token: RAW_GUEST_TOKEN, note: `copied ${RAW_GUEST_TOKEN}` },
          err: new Error(`failed with ${RAW_GUEST_TOKEN}`),
        },
        `request carried ${RAW_GUEST_TOKEN}`
      );

      const output = logChunks.join("");
      expect(output.length).toBeGreaterThan(0);
      expect(output).not.toContain(RAW_GUEST_TOKEN);
      expect(output).not.toContain(INTERNAL_SECRET);
      expect(output).toContain("[REDACTED");
    });
  });
});
