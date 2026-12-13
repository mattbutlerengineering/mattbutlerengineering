import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { mcpRoutes, MCP_TOOL_NAMES, type McpApiFactory } from "./mcp.js";

vi.mock("@mbe/sentry/node", () => ({ captureHandledError: vi.fn() }));

const VENUE = { id: "v1", name: "Bar Uno", slug: "bar-uno", ianaTimezone: "America/New_York" };
const api = {
  venues: { list: vi.fn(async () => ({ data: [VENUE] })), get: vi.fn(async () => VENUE) },
  accessTokens: { current: vi.fn(async () => ({ write: false })) },
};
const token = `mbe_pat_${"modern".padEnd(43, "x")}`;

/** A 2026-07-28 client: no initialize, no session; the envelope rides on each request (#11865). */
describe("remote MCP endpoint, spec 2026-07-28", () => {
  let app: FastifyInstance;
  let url: string;

  beforeEach(async () => {
    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: false });
    await app.register(mcpRoutes, {
      createApi: (() => api) as unknown as McpApiFactory,
      rateLimit: { max: 1000, timeWindow: "1 minute" },
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/api/gen/mcp`;
  });

  afterEach(async () => {
    await app.close();
  });

  it("negotiates the modern revision, lists and calls tools without a session", async () => {
    const client = new Client(
      { name: "test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } }
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      })
    );
    expect(client.getProtocolEra()).toBe("modern");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([...MCP_TOOL_NAMES]);
    const result = await client.callTool({ name: "list_venues", arguments: {} });
    expect(result.isError).toBeFalsy();
    await client.close();
  });

  it("returns invalid arguments and an unknown tool as isError results on the modern path too", async () => {
    const client = new Client(
      { name: "test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } }
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      })
    );
    try {
      const unknownProperty = await client.callTool({
        name: "list_venues",
        arguments: { surprise: true },
      });
      expect(unknownProperty.isError).toBe(true);
      const wrongType = await client.callTool({
        name: "search_guests",
        arguments: { venueId: 42 },
      });
      expect(wrongType.isError).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("answers 401 to a modern request with a bad token", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer nope",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
  });
});
