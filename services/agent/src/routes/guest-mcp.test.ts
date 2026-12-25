import { Writable } from "node:stream";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import {
  GUEST_AGENT_TOKEN_SERVICE_HEADER,
  GUEST_AGENT_TOKEN_VERIFY_PATH,
  type VerifiedGuestAgentToken,
} from "@mbe/types";
import {
  GUEST_MCP_PATH,
  guestMcpRoutes,
  type GuestTokenVerifier,
  type VerifyGuestTokenResult,
} from "./guest-mcp.js";
import { mcpRoutes } from "./mcp.js";
import { mcpTokenId } from "./mcp-call-log.js";

const gat = (name: string) => `mbe_gat_${name.padEnd(43, "x")}`;
const pat = (name: string) => `mbe_pat_${name.padEnd(43, "x")}`;

const VERIFIED_TOKEN: VerifiedGuestAgentToken = {
  tokenId: "tok_guest_1",
  venueId: "venue_1",
  venueSlug: "the-oak-table",
  guestId: "guest_secret_pii_id",
  prefix: "mbe_gat_okxx",
  label: "My Personal Secret Label",
  scopes: {
    maxPartySize: 4,
    maxDepositCents: 10_000,
    shareDietary: false,
    allowCancel: false,
  },
};

const ROUND_TRIP_MS = 2;

const mcpHeaders = (token?: string, extra: Record<string, string> = {}) => ({
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  ...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
  ...extra,
});

const parseMcpBody = (body: string): Record<string, unknown> => {
  const trimmed = body.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed) as Record<string, unknown>;
  const dataLine = trimmed.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) throw new Error(`Unexpected MCP response body: ${body}`);
  return JSON.parse(dataLine.slice("data: ".length)) as Record<string, unknown>;
};

describe("guest MCP endpoint (/api/gen/guest-mcp)", () => {
  let app: FastifyInstance;
  let activeTokens: Set<string>;
  let verifyToken: ReturnType<typeof vi.fn<GuestTokenVerifier>>;
  let rawLogs: string;

  beforeEach(async () => {
    rawLogs = "";
    const stream = new Writable({
      write(chunk, _enc, done) {
        rawLogs += String(chunk);
        done();
      },
    });
    activeTokens = new Set([gat("ok"), gat("a"), gat("b")]);
    verifyToken = vi.fn<GuestTokenVerifier>(async (token): Promise<VerifyGuestTokenResult> => {
      if (activeTokens.has(token)) {
        return { ok: true, token: VERIFIED_TOKEN };
      }
      return { ok: false, reason: "unauthorized" };
    });

    app = Fastify({ logger: { level: "info", stream } });
    await app.register(rateLimit, { global: false });
    await app.register(guestMcpRoutes, {
      verifyToken,
      rateLimit: { max: 1000, timeWindow: "1 minute" },
    });
    await app.register(mcpRoutes, {
      createApi: () => {
        throw new Error("staff mcp createApi must not be called for a guest token");
      },
      rateLimit: { max: 1000, timeWindow: "1 minute" },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const postGuest = (
    payload: Record<string, unknown> = { jsonrpc: "2.0", id: 1, method: "tools/list" },
    headers: Record<string, string> = {}
  ) =>
    app.inject({
      method: "POST",
      url: GUEST_MCP_PATH,
      headers,
      payload,
    });

  it("answers 401 with WWW-Authenticate when no token is sent", async () => {
    const res = await postGuest(undefined, mcpHeaders());
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toBe('Bearer realm="mbe-guest-mcp"');
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it.each([
    ["a JWT", "header.claims.signature"],
    ["a staff mbe_pat_ token", pat("staff")],
    ["a short guest token", "mbe_gat_short"],
    ["a long guest token", `${gat("ok")}x`],
    ["a guest token with a dot", gat("a.b.c")],
    ["a JWT behind the mbe_gat_ prefix", "mbe_gat_a.b.c"],
  ])("rejects %s with 401 and WWW-Authenticate without calling verifier", async (_name, bearer) => {
    const res = await postGuest(undefined, mcpHeaders(bearer));
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toBe('Bearer realm="mbe-guest-mcp"');
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it("accepts a valid mbe_gat_ token and serves stateless MCP tools/list", async () => {
    const res = await postGuest(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      mcpHeaders(gat("ok"))
    );
    expect(res.statusCode).toBe(200);
    const body = parseMcpBody(res.body) as {
      jsonrpc: string;
      id: number;
      result: { tools: Array<{ name: string; annotations: Record<string, unknown> }> };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBe(1);
    expect(body.result.tools.map((t) => t.name)).toEqual([
      "search_availability",
      "get_venue_info",
      "list_my_reservations",
      "preview_and_hold",
      "confirm_booking",
      "modify_or_cancel_reservation",
      "join_slot_alert",
    ]);
    const readOnly = new Set(["search_availability", "get_venue_info", "list_my_reservations"]);
    for (const tool of body.result.tools) {
      if (readOnly.has(tool.name)) {
        expect(tool.annotations).toMatchObject({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        });
      } else {
        expect(tool.annotations).toMatchObject({
          readOnlyHint: false,
          openWorldHint: false,
        });
      }
    }
    expect(verifyToken).toHaveBeenCalledWith(gat("ok"));
  });

  it("rejects a token immediately on the next request after revocation", async () => {
    const token = gat("ok");
    const first = await postGuest(undefined, mcpHeaders(token));
    expect(first.statusCode).toBe(200);

    activeTokens.delete(token);

    const second = await postGuest(undefined, mcpHeaders(token));
    expect(second.statusCode).toBe(401);
    expect(second.headers["www-authenticate"]).toBe('Bearer realm="mbe-guest-mcp"');
  });

  it("rejects guest mbe_gat_ tokens on staff /api/gen/mcp with 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/gen/mcp",
      headers: mcpHeaders(gat("ok")),
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toBe('Bearer realm="mbe-mcp"');
  });

  it("returns 405 with Allow: POST for GET and DELETE", async () => {
    const getRes = await app.inject({ method: "GET", url: GUEST_MCP_PATH });
    expect(getRes.statusCode).toBe(405);
    expect(getRes.headers["allow"]).toBe("POST");

    const delRes = await app.inject({ method: "DELETE", url: GUEST_MCP_PATH });
    expect(delRes.statusCode).toBe(405);
    expect(delRes.headers["allow"]).toBe("POST");
  });

  describe("Origin DNS-rebinding protection", () => {
    it("rejects a disallowed foreign origin with 403 and no CORS headers", async () => {
      const res = await postGuest(
        undefined,
        mcpHeaders(gat("ok"), { origin: "https://evil.example" })
      );
      expect(res.statusCode).toBe(403);
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
      expect(verifyToken).not.toHaveBeenCalled();
    });

    it("rejects Origin: null with 403", async () => {
      const res = await postGuest(undefined, mcpHeaders(gat("ok"), { origin: "null" }));
      expect(res.statusCode).toBe(403);
      expect(verifyToken).not.toHaveBeenCalled();
    });

    it("allows an explicitly allowlisted origin", async () => {
      const originApp = Fastify({ logger: false });
      await originApp.register(rateLimit, { global: false });
      await originApp.register(guestMcpRoutes, {
        verifyToken,
        allowedOrigins: ["app.example.com"],
      });
      try {
        const allowed = await originApp.inject({
          method: "POST",
          url: GUEST_MCP_PATH,
          headers: mcpHeaders(gat("ok"), { origin: "https://app.example.com" }),
          payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
        });
        expect(allowed.statusCode).toBe(200);

        const denied = await originApp.inject({
          method: "POST",
          url: GUEST_MCP_PATH,
          headers: mcpHeaders(gat("ok"), { origin: "https://other.example.com" }),
          payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
        });
        expect(denied.statusCode).toBe(403);
      } finally {
        await originApp.close();
      }
    });
  });

  it("rate limits per token", async () => {
    const limitedApp = Fastify({ logger: false });
    await limitedApp.register(rateLimit, { global: false });
    await limitedApp.register(guestMcpRoutes, {
      verifyToken,
      rateLimit: { max: 1, timeWindow: "1 minute" },
    });
    try {
      const send = (token: string) =>
        limitedApp.inject({
          method: "POST",
          url: GUEST_MCP_PATH,
          headers: mcpHeaders(token),
          payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
        });

      expect((await send(gat("a"))).statusCode).toBe(200);
      const limited = await send(gat("a"));
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["retry-after"]).toBeDefined();
      expect((await send(gat("b"))).statusCode).toBe(200);
    } finally {
      await limitedApp.close();
    }
  });

  describe("refused-token IP rate limiting", () => {
    let failedApp: FastifyInstance;
    let forwarded: string[];
    let failWithUnavailable: boolean;

    beforeEach(async () => {
      forwarded = [];
      failWithUnavailable = false;
      failedApp = Fastify({ logger: false });
      await failedApp.register(rateLimit, { global: false });
      await failedApp.register(guestMcpRoutes, {
        verifyToken: async (token) => {
          forwarded.push(token);
          if (failWithUnavailable) {
            return { ok: false, reason: "unavailable", status: 503 };
          }
          if (new Set([gat("ok")]).has(token)) {
            return { ok: true, token: VERIFIED_TOKEN };
          }
          await new Promise((resolve) => setTimeout(resolve, ROUND_TRIP_MS));
          return { ok: false, reason: "unauthorized" };
        },
      });
    });

    afterEach(async () => {
      await failedApp.close();
    });

    const post = (token: string, remoteAddress = "10.0.0.1") =>
      failedApp.inject({
        method: "POST",
        url: GUEST_MCP_PATH,
        remoteAddress,
        headers: mcpHeaders(token),
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });

    it("stops forwarding an IP's refused tokens after 10 attempts", async () => {
      const codes: number[] = [];
      for (let i = 0; i < 15; i++) {
        codes.push((await post(gat(`made_up_${i}`))).statusCode);
      }
      expect(codes).toEqual([...Array(10).fill(401), ...Array(5).fill(429)]);
      expect(forwarded).toHaveLength(10);
      expect((await post(gat("ok"), "10.0.0.2")).statusCode).toBe(200);
    });

    it("forwards no more than 10 of 100 made-up tokens sent concurrently", async () => {
      const responses = await Promise.all(
        Array.from({ length: 100 }, (_, i) => post(gat(`made_up_${i}`)))
      );
      const codes = responses.map((r) => r.statusCode);
      expect(forwarded).toHaveLength(10);
      expect(codes.filter((c) => c === 401)).toHaveLength(10);
      expect(codes.filter((c) => c === 429)).toHaveLength(90);
    });

    it("refunds the slot when the token is accepted or verifier is unavailable", async () => {
      for (let i = 0; i < 15; i++) {
        expect((await post(gat("ok"))).statusCode).toBe(200);
      }
      failWithUnavailable = true;
      for (let i = 0; i < 15; i++) {
        expect((await post(gat(`outage_${i}`))).statusCode).toBe(503);
      }
      failWithUnavailable = false;
      const refusedCodes: number[] = [];
      for (let i = 0; i < 10; i++) {
        refusedCodes.push((await post(gat(`bad_${i}`))).statusCode);
      }
      expect(refusedCodes).toEqual(Array(10).fill(401));
    });
  });

  it("emits non-PII structured call logs and never logs raw tokens, guestId, or labels", async () => {
    const okToken = gat("ok");
    const badToken = gat("revoked");

    await postGuest(undefined, mcpHeaders(okToken));
    await postGuest(undefined, mcpHeaders(badToken));

    const lines = rawLogs
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line["msg"] === "guest mcp request");

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      surface: "guest-mcp",
      tokenId: VERIFIED_TOKEN.tokenId,
      venueId: VERIFIED_TOKEN.venueId,
      outcome: "ok",
    });
    expect(typeof lines[0]?.["durationMs"]).toBe("number");
    expect(lines[1]).toMatchObject({
      surface: "guest-mcp",
      tokenId: mcpTokenId(badToken),
      outcome: "unauthorized",
    });

    expect(rawLogs).not.toContain(okToken);
    expect(rawLogs).not.toContain(okToken.slice(8));
    expect(rawLogs).not.toContain(badToken);
    expect(rawLogs).not.toContain(badToken.slice(8));
    expect(rawLogs).not.toContain(VERIFIED_TOKEN.guestId);
    expect(rawLogs).not.toContain(VERIFIED_TOKEN.label);
  });

  describe("default reservations verifier", () => {
    const originalEnv = process.env;
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      process.env = { ...originalEnv, API_BASE_URL: "http://reservations.internal/api" };
    });

    afterEach(() => {
      process.env = originalEnv;
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
    });

    async function makeDefaultApp() {
      const defaultApp = Fastify({ logger: false });
      await defaultApp.register(rateLimit, { global: false });
      await defaultApp.register(guestMcpRoutes);
      return defaultApp;
    }

    it("fails closed with 503 when INTERNAL_SERVICE_TOKEN is unset", async () => {
      delete process.env.INTERNAL_SERVICE_TOKEN;
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy;

      const defaultApp = await makeDefaultApp();
      try {
        const res = await defaultApp.inject({
          method: "POST",
          url: GUEST_MCP_PATH,
          headers: mcpHeaders(gat("ok")),
          payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
        });
        expect(res.statusCode).toBe(503);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        await defaultApp.close();
      }
    });

    it("calls GUEST_AGENT_TOKEN_VERIFY_PATH with INTERNAL_SERVICE_TOKEN and handles 200/401/503", async () => {
      process.env.INTERNAL_SERVICE_TOKEN = "test-internal-secret";
      const fetchSpy = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: VERIFIED_TOKEN }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: 401 }), { status: 401 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: { bad: true } }), { status: 200 })
        )
        .mockRejectedValueOnce(new TypeError("network down"));
      globalThis.fetch = fetchSpy;

      const defaultApp = await makeDefaultApp();
      try {
        const send = () =>
          defaultApp.inject({
            method: "POST",
            url: GUEST_MCP_PATH,
            headers: mcpHeaders(gat("ok")),
            payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
          });

        expect((await send()).statusCode).toBe(200);
        expect(fetchSpy).toHaveBeenCalledWith(
          `http://reservations.internal${GUEST_AGENT_TOKEN_VERIFY_PATH}`,
          expect.objectContaining({
            method: "POST",
            headers: expect.objectContaining({
              authorization: `Bearer ${gat("ok")}`,
              [GUEST_AGENT_TOKEN_SERVICE_HEADER]: "test-internal-secret",
            }),
          })
        );

        const rejected = await send();
        expect(rejected.statusCode).toBe(401);
        expect(rejected.headers["www-authenticate"]).toBe('Bearer realm="mbe-guest-mcp"');

        expect((await send()).statusCode).toBe(503);
        expect((await send()).statusCode).toBe(503);
      } finally {
        await defaultApp.close();
      }
    });
  });
});
