import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import { captureHandledError } from "@mbe/sentry/node";
import * as genAgentToolsModule from "./gen-agent-tools.js";
import { mcpRoutes, MCP_TOOL_NAMES, type McpApiFactory } from "./mcp.js";
import { unwrapMcpResult } from "./mcp-result.js";

vi.mock("@mbe/sentry/node", () => ({ captureHandledError: vi.fn() }));

function problem(status: number, detail = "Refused.") {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail },
  });
}

const VENUE = { id: "v1", name: "Bar Uno", slug: "bar-uno", ianaTimezone: "America/New_York" };

function createMockApi() {
  return {
    venues: {
      list: vi.fn(async () => ({ data: [VENUE] })),
      get: vi.fn(async (id: string) => {
        if (id !== "v1") throw problem(403, "Not a member of this venue.");
        return VENUE;
      }),
    },
    availability: {
      getVenueAvailability: vi.fn(async () => ({ data: [{ time: "2026-12-01T23:00:00.000Z" }] })),
      traceDay: vi.fn(async () => ({
        serviceDate: "2026-12-01",
        partySize: 2,
        channel: "online",
        basis: "current_rules",
        day: { explanation: [] },
        times: [
          {
            serviceId: "d",
            serviceName: "Dinner",
            minute: 1020,
            time: "17:00",
            outcome: "bookable",
          },
        ],
      })),
    },
    reservations: {
      list: vi.fn(async () => ({
        data: [{ id: "r1", guestName: "Ana Lopez", startTime: "2026-12-01T23:00:00.000Z" }],
      })),
    },
    guests: { search: vi.fn(async () => ({ data: [{ id: "g1", name: "Ana Lopez" }] })) },
  };
}

/** A token of the shape the reservations API mints: the prefix and 43 base64url characters. */
const pat = (name: string) => `mbe_pat_${name.padEnd(43, "x")}`;

// Only needs to be non-zero for requests sent together to overlap (see the
// "failed tokens" describe below) — not a real round trip, so kept tiny.
const ROUND_TRIP_MS = 2;

describe("remote MCP endpoint", () => {
  let app: FastifyInstance;
  let api: ReturnType<typeof createMockApi>;
  let seenTokens: string[];
  let url: string;

  beforeAll(async () => {
    const factory: McpApiFactory = (token) => {
      seenTokens.push(token);
      if (new Set([pat("revoked")]).has(token)) {
        return {
          ...api,
          venues: { ...api.venues, list: vi.fn(async () => Promise.reject(problem(401))) },
        } as never;
      }
      return api as never;
    };
    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: false });
    await app.register(mcpRoutes, {
      createApi: factory,
      rateLimit: { max: 1000, timeWindow: "1 minute" },
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/api/gen/mcp`;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    api = createMockApi();
    seenTokens = [];
  });

  async function connect(token: string): Promise<Client> {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      })
    );
    return client;
  }

  it("answers 401 with WWW-Authenticate when no token is sent", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
  });

  it("answers 401 for a revoked or invalid token", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${pat("revoked")}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
  });

  it("lists exactly the five read tools plus list_venues, none of them writes", async () => {
    const client = await connect(pat("ok"));
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "check_availability",
        "explain_availability",
        "list_today_reservations",
        "list_venues",
        "lookup_reservation",
        "search_guests",
      ].sort()
    );
    expect([...MCP_TOOL_NAMES].sort()).toEqual(names);
    for (const name of names) expect(GEN_WRITE_TOOL_NAMES).not.toContain(name);
    // Each venue-scoped tool takes a venueId.
    for (const tool of tools.filter((t) => t.name !== "list_venues")) {
      expect(Object.keys(tool.inputSchema.properties ?? {})).toContain("venueId");
    }
    await client.close();
  });

  it("list_venues returns the venues the token's user belongs to, forwarding the bearer", async () => {
    const client = await connect(pat("ok"));
    const result = await client.callTool({ name: "list_venues", arguments: {} });
    expect(JSON.stringify(result.content)).toContain("Bar Uno");
    expect(seenTokens.every((t) => t === pat("ok"))).toBe(true);
    await client.close();
  });

  it("list_venues returns no venue configuration, whatever the API sends (#11734)", async () => {
    const configured = { ...VENUE, settings: { webhookSecret: "do-not-return" } };
    api.venues.list.mockResolvedValue({ data: [configured] });
    const client = await connect(pat("ok"));
    const result = await client.callTool({ name: "list_venues", arguments: {} });
    const [{ text }] = result.content as [{ text: string }];
    expect(unwrapMcpResult(text)).toEqual({
      venues: [{ id: "v1", name: "Bar Uno", ianaTimezone: "America/New_York" }],
    });
    await client.close();
  });

  it("check_availability happy path", async () => {
    const client = await connect(pat("ok"));
    const result = await client.callTool({
      name: "check_availability",
      arguments: { venueId: "v1", date: "2026-12-01", partySize: 2 },
    });
    expect(result.isError).toBeFalsy();
    expect(api.availability.getVenueAvailability).toHaveBeenCalledWith("v1", {
      date: "2026-12-01",
      partySize: 2,
    });
    await client.close();
  });

  it("explain_availability happy path, traced for the venue", async () => {
    const client = await connect(pat("ok"));
    const result = await client.callTool({
      name: "explain_availability",
      arguments: { venueId: "v1", date: "2026-12-01", partySize: 2 },
    });
    expect(result.isError).toBeFalsy();
    expect(api.availability.traceDay).toHaveBeenCalledWith("v1", {
      date: "2026-12-01",
      partySize: 2,
    });
    await client.close();
  });

  it("tells the model check_booking_time is not available here", async () => {
    const client = await connect(pat("ok"));
    const { tools } = await client.listTools();
    for (const name of ["check_availability", "explain_availability"]) {
      expect(tools.find((t) => t.name === name)?.description).toMatch(
        /check_booking_time is not available over MCP/
      );
    }
    await client.close();
  });

  it("lookup_reservation happy path", async () => {
    const client = await connect(pat("ok"));
    const result = await client.callTool({
      name: "lookup_reservation",
      arguments: { venueId: "v1", date: "2026-12-01" },
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain("Ana Lopez");
    await client.close();
  });

  it("search_guests happy path", async () => {
    const client = await connect(pat("ok"));
    const result = await client.callTool({
      name: "search_guests",
      arguments: { venueId: "v1", query: "ana" },
    });
    expect(result.isError).toBeFalsy();
    expect(api.guests.search).toHaveBeenCalledWith({ venueId: "v1", query: "ana" });
    await client.close();
  });

  it("list_today_reservations happy path", async () => {
    const client = await connect(pat("ok"));
    const result = await client.callTool({
      name: "list_today_reservations",
      arguments: { venueId: "v1", date: "2026-12-01" },
    });
    expect(result.isError).toBeFalsy();
    expect(api.reservations.list).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "v1", date: "2026-12-01" })
    );
    await client.close();
  });

  it("refuses a venue the token's user does not belong to without reading any data", async () => {
    const client = await connect(pat("ok"));
    const result = await client.callTool({
      name: "search_guests",
      arguments: { venueId: "someone-elses", query: "ana" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Not a member");
    expect(api.guests.search).not.toHaveBeenCalled();
    await client.close();
  });

  describe("Sentry capture (#11146)", () => {
    beforeEach(() => {
      vi.mocked(captureHandledError).mockClear();
    });

    it("captures an unexpected venue lookup failure with the tool and venue tags", async () => {
      const boom = new Error("db down");
      api.venues.get.mockRejectedValue(boom);
      const client = await connect(pat("ok"));
      const result = await client.callTool({
        name: "search_guests",
        arguments: { venueId: "v1", query: "ana" },
      });
      expect(result.isError).toBe(true);
      expect(captureHandledError).toHaveBeenCalledWith(boom, {
        tool: "search_guests",
        venueId: "v1",
      });
      await client.close();
    });

    it("captures a list_venues failure with the tool tag and no venue", async () => {
      const boom = new Error("db down");
      api.venues.list.mockImplementation(async (params?: { limit?: number }) => {
        if (params?.limit === 100) throw boom;
        return { data: [VENUE] };
      });
      const client = await connect(pat("ok"));
      const result = await client.callTool({ name: "list_venues", arguments: {} });
      expect(result.isError).toBe(true);
      expect(captureHandledError).toHaveBeenCalledWith(boom, { tool: "list_venues" });
      await client.close();
    });

    it("does not capture a refusal such as a venue the user does not belong to", async () => {
      const client = await connect(pat("ok"));
      await client.callTool({
        name: "search_guests",
        arguments: { venueId: "someone-elses", query: "ana" },
      });
      expect(captureHandledError).not.toHaveBeenCalled();
      await client.close();
    });
  });

  it("rate limits per token", async () => {
    const limitedApp = Fastify({ logger: false });
    await limitedApp.register(rateLimit, { global: false });
    await limitedApp.register(mcpRoutes, {
      createApi: () => api as never,
      rateLimit: { max: 1, timeWindow: "1 minute" },
    });
    try {
      const init = (token: string) =>
        limitedApp.inject({
          method: "POST",
          url: "/api/gen/mcp",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
        });
      await init(pat("a"));
      expect((await init(pat("a"))).statusCode).toBe(429);
      expect((await init(pat("b"))).statusCode).not.toBe(429);
    } finally {
      await limitedApp.close();
    }
  });

  describe("failed tokens", () => {
    let failedApp: FastifyInstance;
    let forwarded: string[];

    beforeEach(async () => {
      forwarded = [];
      failedApp = Fastify({ logger: false });
      await failedApp.register(rateLimit, { global: false });
      await failedApp.register(mcpRoutes, {
        createApi: (token) => {
          forwarded.push(token);
          if (!token.startsWith("mbe_pat_made_up")) return api as never;
          // Refused after a round trip, so requests sent together overlap.
          const refuse = async () => {
            await new Promise((resolve) => setTimeout(resolve, ROUND_TRIP_MS));
            throw problem(401);
          };
          return { ...api, venues: { ...api.venues, list: vi.fn(refuse) } } as never;
        },
      });
    });

    afterEach(async () => {
      await failedApp.close();
    });

    const post = (token: string, remoteAddress = "10.0.0.1") =>
      failedApp.inject({
        method: "POST",
        url: "/api/gen/mcp",
        remoteAddress,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${token}`,
        },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });

    const guess = async (count: number) => {
      const codes: number[] = [];
      for (let i = 0; i < count; i++) {
        codes.push((await post(pat(`made_up_${i}`))).statusCode);
      }
      return codes;
    };

    it("stops forwarding an IP's tokens after 10 are refused, however fresh each one is", async () => {
      const codes = await guess(15);

      expect(codes).toEqual([...Array(10).fill(401), ...Array(5).fill(429)]);
      expect(forwarded).toHaveLength(10);
    });

    it("leaves other IPs alone", async () => {
      await guess(15);

      expect((await post(pat("ok"), "10.0.0.2")).statusCode).toBe(200);
    });

    it("never counts accepted tokens", async () => {
      for (let i = 0; i < 20; i++) expect((await post(pat("ok"))).statusCode).toBe(200);
    });

    it.each([
      ["a JWT", "header.claims.signature"],
      ["a JWT behind the token prefix", "mbe_pat_a.b.c"],
      ["a short token", "mbe_pat_ok"],
      ["a long token", `${pat("ok")}x`],
      ["a token with a dot", pat("a.b.c")],
    ])("refuses %s without forwarding it", async (_name, bearer) => {
      const res = await post(bearer);

      expect(res.statusCode).toBe(401);
      expect(forwarded).toHaveLength(0);
    });

    it("forwards no more than 10 of 100 made-up tokens sent at once", async () => {
      const responses = await Promise.all(
        Array.from({ length: 100 }, (_, i) => post(pat(`made_up_${i}`)))
      );

      const codes = responses.map((r) => r.statusCode);
      expect(forwarded).toHaveLength(10);
      expect(codes.filter((c) => c === 401)).toHaveLength(10);
      expect(codes.filter((c) => c === 429)).toHaveLength(90);
    });

    it("gives the slot back when a token is accepted, even after a burst", async () => {
      await Promise.all(Array.from({ length: 30 }, () => post(pat("ok"))));

      const codes = await guess(10);

      expect(codes).toEqual(Array(10).fill(401));
    });
  });

  it("instantiates createAgentTools at most once per MCP POST after warmup (#12941)", async () => {
    const client = await connect(pat("ok"));
    // Warm up the read-only schema templates via listTools.
    await client.listTools();

    const spy = vi.spyOn(genAgentToolsModule, "createAgentTools");
    try {
      // Subsequent tools/list needs zero createAgentTools calls (schemas are hoisted).
      await client.listTools();
      expect(spy).toHaveBeenCalledTimes(0);

      // list_venues needs zero createAgentTools calls.
      await client.callTool({ name: "list_venues", arguments: {} });
      expect(spy).toHaveBeenCalledTimes(0);

      // A venue tool call instantiates createAgentTools exactly once (down from 2)
      // and passes the per-request venueId + timeZone.
      await client.callTool({
        name: "search_guests",
        arguments: { venueId: "v1", query: "ana" },
      });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]?.[2]).toEqual({
        venueId: "v1",
        timeZone: "America/New_York",
      });

      spy.mockClear();
      await client.callTool({
        name: "lookup_reservation",
        arguments: { venueId: "v1", date: "2026-12-01" },
      });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      await client.close();
    }
  });

  it("sends no CORS headers to a foreign origin", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: "{}",
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});
