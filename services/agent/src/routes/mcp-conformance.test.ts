import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpRoutes, type McpApiFactory } from "./mcp.js";

vi.mock("@mbe/sentry/node", () => ({ captureHandledError: vi.fn() }));

/**
 * Conformance rules from ADR-052, checked against everything `tools/list`
 * returns, so a tool added later is covered without touching this file. Rules
 * that need a human (eval quality, description wording) are in the ADR, not here.
 */

const VENUE = { id: "v1", name: "Bar Uno", slug: "bar-uno", ianaTimezone: "America/New_York" };
const pat = (name: string) => `mbe_pat_${name.padEnd(43, "x")}`;
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const MAX_DESCRIPTION_CHARS = 1500;

/** A reservation with every field the API sends, the way a busy venue's page would carry it. */
const fullReservation = (i: number) => ({
  id: `res-${String(i).padStart(6, "0")}`,
  date: "2026-12-12",
  startTime: "2026-12-13T01:30:00.000Z",
  endTime: "2026-12-13T03:00:00.000Z",
  partySize: 4,
  status: "CONFIRMED",
  notes: "Window table if possible. Celebrating an anniversary, one guest is vegetarian.",
  cancellationReason: null,
  cancellationNote: null,
  guestName: `Guest Number ${i}`,
  guestEmail: `guest${i}@example.com`,
  guestPhone: "+12065550100",
  guestId: `guest-${String(i).padStart(6, "0")}`,
  userId: null,
  occasion: "ANNIVERSARY",
  seatingPreference: "WINDOW",
  tableId: `table-${String(i % 20).padStart(4, "0")}`,
  table: { id: `table-${String(i % 20).padStart(4, "0")}`, name: `Table ${i % 20}`, capacity: 4 },
  guest: { visitCount: 3, communicationPreference: "EMAIL" },
  venueId: "v1",
  createdAt: "2026-12-01T18:00:00.000Z",
  updatedAt: "2026-12-10T18:00:00.000Z",
});
const reservationPage = (n: number) => ({
  data: Array.from({ length: n }, (_, i) => fullReservation(i)),
});

function mockApi(write: boolean) {
  return {
    venues: { list: vi.fn(async () => ({ data: [VENUE] })), get: vi.fn(async () => VENUE) },
    reservations: { list: vi.fn(async (q: { limit?: number }) => reservationPage(q.limit ?? 20)) },
    guests: { search: vi.fn(async () => ({ data: [] })) },
    accessTokens: { current: vi.fn(async () => ({ write })) },
  };
}

describe("MCP tool conformance (ADR-052)", () => {
  let app: FastifyInstance;
  let url: string;

  beforeAll(async () => {
    const factory: McpApiFactory = (token) => {
      if (new Set([pat("down")]).has(token)) {
        const api = mockApi(false);
        api.venues.list = vi.fn(async () => Promise.reject(new Error("upstream is down")));
        return api as unknown as ReturnType<McpApiFactory>;
      }
      return mockApi(new Set([pat("writer")]).has(token)) as unknown as ReturnType<McpApiFactory>;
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

  async function listTools(token: string) {
    const client = new Client({ name: "conformance", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      })
    );
    try {
      return (await client.listTools()).tools;
    } finally {
      await client.close();
    }
  }

  // Size ceilings for `JSON.stringify(tools).length` per scope, each the measured size plus 10%.
  // Ceilings only go down; raising one needs a written reason (same rule as ADR-051).
  const scopes = [
    { label: "read-only token", token: pat("reader"), writes: false, ceiling: 5617 },
    { label: "write-scoped token", token: pat("writer"), writes: true, ceiling: 9644 },
  ] as const;

  describe.each(scopes)("$label", ({ token, writes, ceiling }) => {
    it("names are valid and unique, and the order is stable", async () => {
      const first = await listTools(token);
      const second = await listTools(token);
      const names = first.map((t) => t.name);
      for (const name of names) expect(name).toMatch(TOOL_NAME);
      expect(new Set(names).size).toBe(names.length);
      expect(second.map((t) => t.name)).toEqual(names);
    });

    it("every tool has a title and a bounded, non-empty description", async () => {
      for (const tool of await listTools(token)) {
        expect(tool.title?.trim(), `${tool.name} title`).toBeTruthy();
        expect(tool.description?.trim(), `${tool.name} description`).toBeTruthy();
        expect(
          (tool.description ?? "").length,
          `${tool.name} description size`
        ).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
      }
    });

    it("every tool has an object input schema that rejects unknown properties", async () => {
      for (const tool of await listTools(token)) {
        expect(tool.inputSchema.type, `${tool.name} schema type`).toBe("object");
        expect(tool.inputSchema.additionalProperties, `${tool.name} additionalProperties`).toBe(
          false
        );
      }
    });

    it("every tool declares readOnlyHint and destructiveHint, and writes are never read-only", async () => {
      const tools = await listTools(token);
      for (const tool of tools) {
        const a = tool.annotations;
        expect(typeof a?.readOnlyHint, `${tool.name} readOnlyHint`).toBe("boolean");
        expect(typeof a?.destructiveHint, `${tool.name} destructiveHint`).toBe("boolean");
        if (a?.readOnlyHint) expect(a.destructiveHint, `${tool.name}`).toBe(false);
      }
      const hasWrite = tools.some((t) => t.annotations?.readOnlyHint === false);
      expect(hasWrite).toBe(writes);
    });

    it("every tool declares all four hints with the values ADR-052 gives its kind", async () => {
      for (const tool of await listTools(token)) {
        const a = tool.annotations;
        const expected =
          a?.readOnlyHint === false
            ? {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: false,
              }
            : {
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
              };
        for (const [hint, value] of Object.entries(expected)) {
          expect(a?.[hint as keyof typeof expected], `${tool.name} ${hint}`).toBe(value);
        }
      }
    });

    it("the tool list stays under its size ceiling (T9)", async () => {
      const size = JSON.stringify(await listTools(token)).length;
      expect(size, `tools/list is ${size} chars`).toBeLessThanOrEqual(ceiling);
    });

    it("the tool definitions match the reviewed snapshot (rug-pull guard)", async () => {
      const tools = await listTools(token);
      const pinned = tools.map(({ name, title, description, inputSchema, annotations }) => ({
        name,
        title,
        description,
        inputSchema,
        annotations,
      }));
      // The whole definition, not a hash, so a reviewer sees what changed in the .snap diff.
      expect(pinned).toMatchSnapshot();
    });
  });

  it("refuses a browser Origin that is not allowed, before any token check", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        origin: "https://evil.example",
        authorization: `Bearer ${pat("reader")}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(403);
  });

  it("does not leak the token or upstream errors in a 401 body", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer nope" },
      body: "{}",
    });
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain("nope");
  });

  it("answers 503, not a pass, when the token cannot be checked", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${pat("down")}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("upstream is down");
  });

  it.each(["GET", "DELETE"])("answers %s with 405 and Allow: POST", async (method) => {
    const res = await fetch(url, { method, headers: { authorization: `Bearer ${pat("reader")}` } });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("refuses a disallowed Origin before looking at the token", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        origin: "https://evil.example",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(403);
  });

  it("lets an Origin through only when its hostname is listed", async () => {
    const listed = Fastify({ logger: false });
    await listed.register(rateLimit, { global: false });
    await listed.register(mcpRoutes, {
      createApi: (() => mockApi(false)) as unknown as McpApiFactory,
      rateLimit: { max: 1000, timeWindow: "1 minute" },
      allowedOrigins: ["ok.example"],
    });
    await listed.listen({ port: 0, host: "127.0.0.1" });
    const address = listed.server.address();
    const listedUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/api/gen/mcp`;
    const call = (origin: string) =>
      fetch(listedUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${pat("reader")}`,
          origin,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    try {
      expect((await call("https://ok.example")).status).toBe(200);
      // The SDK matches the hostname only, so a port does not matter.
      expect((await call("https://ok.example:8443")).status).toBe(200);
      // Hostname-only, so scheme and case do not matter (ADR-052 X2 records this trade-off).
      expect((await call("http://ok.example")).status).toBe(200);
      expect((await call("HTTPS://OK.EXAMPLE")).status).toBe(200);
      expect((await call("https://ok.example.evil.test")).status).toBe(403);
    } finally {
      await listed.close();
    }
  });

  it("refuses the opaque Origin: null", async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        origin: "null",
        authorization: `Bearer ${pat("reader")}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(403);
  });

  it("returns invalid arguments as an isError result, not a protocol error", async () => {
    const client = new Client({ name: "conformance", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${pat("reader")}` } },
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

  /**
   * ADR-052 R3: result size at the page cap. Measured on 2026-12-12 with
   * full-field mock rows: 87,121 and 43,691 characters before the MCP projection
   * (#11866), 22,971 each after, and 26,321 once `localTime` and `localDateTime` were kept
   * so a client states the venue-local time (the one written raise: the model needs those fields). The target is about 40,000 (Claude Code warns
   * above 10,000 tokens and spills text over 50,000 characters to a file). These
   * ceilings are the measured size plus 10%; they only go down, and a lower one
   * needs no reason.
   */
  it.each([
    ["lookup_reservation", 28_960],
    ["list_today_reservations", 28_960],
  ] as const)("%s stays under its size ceiling at the page cap", async (name, ceiling) => {
    const client = new Client({ name: "conformance", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${pat("reader")}` } },
      })
    );
    try {
      const res = await client.callTool({
        name,
        arguments: { venueId: "v1", date: "2026-12-12" },
      });
      expect(res.isError).not.toBe(true);
      expect(JSON.stringify(res.content).length).toBeLessThanOrEqual(ceiling);
    } finally {
      await client.close();
    }
  });
});
