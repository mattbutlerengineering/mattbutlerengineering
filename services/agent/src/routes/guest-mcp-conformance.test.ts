import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import {
  GUEST_AGENT_HOLDS_CONFIRM_PATH,
  GUEST_AGENT_HOLDS_PATH,
  GUEST_AGENT_TOKEN_SERVICE_HEADER,
  GUEST_AGENT_TOKEN_VERIFY_PATH,
  guestAgentTokenEndpoints,
} from "@mbe/types";
import { GUEST_MCP_PATH, guestMcpRoutes } from "./guest-mcp.js";
import { unwrapMcpResult } from "./mcp-result.js";

/**
 * Guest MCP lifecycle conformance (#13696): mint → search → hold → confirm → revoke → rejected.
 *
 * Unlike the per-tool tests, nothing is injected into the route: the real token verifier
 * and the real read and write clients run against a `fetch` stub that stands in for the
 * reservations service, so the HTTP contract between the two is what is exercised.
 * That the confirmed row is stored with `source: "guest_agent"` is pinned on the other
 * side, in reservations' `internal-guest-agent.test.ts`.
 */

const API_ORIGIN = "https://api.test";
const SERVICE_TOKEN = "service-token-for-conformance";
const BEARER = `mbe_gat_${"conformance".padEnd(43, "x")}`;
const SLOT = "2026-12-30T19:00:00.000Z";

interface Call {
  readonly method: string;
  readonly path: string;
  readonly headers: Headers;
  readonly body: unknown;
}

function createFakeReservations() {
  const liveTokens = new Set<string>();
  const calls: Call[] = [];
  const json = (body: unknown, status = 200) => Response.json(body, { status });

  const handle = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method ?? "GET", path: url.pathname, headers, body });

    if (url.pathname.startsWith("/public/v1/venues/")) {
      if (url.pathname.endsWith("/availability")) {
        return json({ data: [{ time: SLOT, available: true, tablesAvailable: 2 }] });
      }
      if (url.pathname.endsWith("/sections")) return json({ data: [] });
      return json({
        data: {
          name: "The Oak Table",
          slug: "the-oak-table",
          ianaTimezone: "UTC",
          currencyCode: "USD",
          settings: {},
        },
      });
    }

    if (headers.get(GUEST_AGENT_TOKEN_SERVICE_HEADER) !== SERVICE_TOKEN) {
      return json({ title: "Unauthorized" }, 401);
    }
    if (!liveTokens.has(headers.get("authorization")?.replace("Bearer ", "") ?? "")) {
      return json({ title: "Unauthorized" }, 401);
    }

    if (url.pathname === GUEST_AGENT_TOKEN_VERIFY_PATH) {
      return json(
        guestAgentTokenEndpoints.verify.responses[200].body.parse({
          data: {
            tokenId: "tok_conformance",
            venueId: "venue_a",
            venueSlug: "the-oak-table",
            guestId: "guest_a",
            prefix: "mbe_gat_conf",
            label: "Conformance Assistant",
            scopes: {
              maxPartySize: 4,
              maxDepositCents: 10_000,
              shareDietary: false,
              allowCancel: false,
            },
          },
        })
      );
    }

    if (url.pathname === GUEST_AGENT_HOLDS_PATH) {
      return json(
        {
          data: {
            hold: { id: "hold_1", date: "2026-12-30", startTime: SLOT, partySize: 2 },
            sessionId: "session-secret",
            estimatedDepositCents: 0,
            upgradeFeeCents: 0,
            totalDepositCents: 0,
            currencyCode: "USD",
          },
        },
        201
      );
    }

    if (url.pathname === GUEST_AGENT_HOLDS_CONFIRM_PATH) {
      return json(
        {
          data: {
            reservation: { id: "res_new", startTime: SLOT, partySize: 2, status: "CONFIRMED" },
            dietaryShared: false,
          },
        },
        201
      );
    }

    return json({ title: "Not Found" }, 404);
  };

  return {
    handle,
    calls,
    mint: (token: string) => liveTokens.add(token),
    revoke: (token: string) => liveTokens.delete(token),
  };
}

const postMcp = (app: FastifyInstance, method: string, params?: Record<string, unknown>) =>
  app.inject({
    method: "POST",
    url: GUEST_MCP_PATH,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${BEARER}`,
    },
    payload: { jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) },
  });

async function callTool(app: FastifyInstance, name: string, args: Record<string, unknown>) {
  const res = await postMcp(app, "tools/call", { name, arguments: args });
  expect(res.statusCode).toBe(200);
  const line = res.body.trim().startsWith("{")
    ? res.body
    : res.body.split("\n").find((part) => part.startsWith("data: "))!;
  const { result } = JSON.parse(line.replace(/^data: /, "")) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  expect(result.isError).toBeFalsy();
  return unwrapMcpResult(result.content[0]!.text) as Record<string, unknown>;
}

describe("guest MCP conformance (#13696)", () => {
  let app: FastifyInstance;
  let reservations: ReturnType<typeof createFakeReservations>;

  beforeEach(async () => {
    vi.stubEnv("INTERNAL_SERVICE_TOKEN", SERVICE_TOKEN);
    vi.stubEnv("API_BASE_URL", API_ORIGIN);
    reservations = createFakeReservations();
    vi.stubGlobal("fetch", vi.fn(reservations.handle));
    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: false });
    await app.register(guestMcpRoutes);
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("mint → search → hold → confirm as guest_agent → revoke → 401", async () => {
    reservations.mint(BEARER);

    const found = await callTool(app, "search_availability", { date: "2026-12-30", partySize: 2 });
    expect(found.slots).toEqual([expect.objectContaining({ time: SLOT })]);

    const held = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: SLOT,
      partySize: 2,
    });
    expect(held.status).toBe("preview");
    expect(JSON.stringify(held)).not.toContain("session-secret");

    const confirmed = await callTool(app, "confirm_booking", {
      confirmNonce: held.confirmNonce,
    });
    expect(confirmed).toMatchObject({
      status: "confirmed",
      source: "guest_agent",
      reservation: { id: "res_new", status: "CONFIRMED" },
    });
    const confirmCall = reservations.calls.find((c) => c.path === GUEST_AGENT_HOLDS_CONFIRM_PATH);
    expect(confirmCall?.body).toMatchObject({
      holdId: "hold_1",
      sessionId: "session-secret",
      confirmNonce: expect.any(String),
    });

    reservations.revoke(BEARER);
    const callsBefore = reservations.calls.length;

    for (const [method, params] of [
      ["tools/list", undefined],
      ["tools/call", { name: "confirm_booking", arguments: { confirmNonce: held.confirmNonce } }],
    ] as const) {
      const refused = await postMcp(app, method, params);
      expect(refused.statusCode).toBe(401);
      expect(refused.headers["www-authenticate"]).toBe('Bearer realm="mbe-guest-mcp"');
    }
    // Only the verifier was asked: a revoked token reaches no booking endpoint.
    expect(reservations.calls.slice(callsBefore).map((c) => c.path)).toEqual([
      GUEST_AGENT_TOKEN_VERIFY_PATH,
      GUEST_AGENT_TOKEN_VERIFY_PATH,
    ]);
  });
});
