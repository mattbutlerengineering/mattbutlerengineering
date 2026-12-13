import { Writable } from "node:stream";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpRoutes } from "./mcp.js";
import { mcpTokenId } from "./mcp-call-log.js";

vi.mock("@mbe/sentry/node", () => ({ captureHandledError: vi.fn() }));

const VENUE = { id: "v1", name: "Bar Uno", slug: "bar-uno", ianaTimezone: "America/New_York" };
const GUEST = "Ana Lopez";
const TOKEN = `mbe_pat_${"logtest".padEnd(43, "x")}`;

function refusal() {
  return Object.assign(new Error("403 refused"), {
    problemDetails: { type: "about:blank", title: "Refused", status: 403, detail: "Not a member." },
  });
}

const api = {
  venues: {
    list: vi.fn(async () => ({ data: [VENUE] })),
    get: vi.fn(async (id: string) => {
      if (id !== "v1") throw refusal();
      return VENUE;
    }),
  },
  accessTokens: { current: vi.fn(async () => ({ write: false })) },
  reservations: {
    list: vi.fn(async () => ({
      data: [{ id: "r1", guestName: GUEST, startTime: "2026-12-01T23:00:00.000Z" }],
    })),
  },
};

describe("MCP call log (ADR-052 O1)", () => {
  let app: FastifyInstance;
  let url: string;
  let raw: string;

  beforeEach(async () => {
    raw = "";
    const stream = new Writable({
      write(chunk, _enc, done) {
        raw += String(chunk);
        done();
      },
    });
    app = Fastify({ logger: { level: "info", stream } });
    await app.register(rateLimit, { global: false });
    await app.register(mcpRoutes, {
      createApi: () => api as never,
      rateLimit: { max: 1000, timeWindow: "1 minute" },
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/api/gen/mcp`;
  });

  afterEach(async () => {
    await app.close();
  });

  const callLines = () =>
    raw
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l["msg"] === "mcp tool call");

  async function callTools() {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
      })
    );
    await client.callTool({ name: "list_today_reservations", arguments: { venueId: "v1" } });
    await client.callTool({
      name: "list_today_reservations",
      arguments: { venueId: "not-mine" },
    });
  }

  it("logs one line per call, read and refused, with tool, venue, token id, outcome and duration", async () => {
    await callTools();
    const lines = callLines();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      tool: "list_today_reservations",
      venueId: "v1",
      tokenId: mcpTokenId(TOKEN),
      outcome: "ok",
    });
    expect(lines[1]).toMatchObject({ venueId: "not-mine", outcome: "refused" });
    for (const l of lines) expect(typeof l["durationMs"]).toBe("number");
    expect(mcpTokenId(TOKEN)).toMatch(/^[0-9a-f]{8}$/);
  });

  it("logs an outage as error and the API's own refusal as refused", async () => {
    api.reservations.list.mockRejectedValueOnce(new Error("upstream is down"));
    api.reservations.list.mockRejectedValueOnce(refusal());
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
      })
    );
    await client.callTool({ name: "list_today_reservations", arguments: { venueId: "v1" } });
    await client.callTool({ name: "list_today_reservations", arguments: { venueId: "v1" } });
    const lines = callLines();
    expect(lines.map((l) => l["outcome"])).toEqual(["error", "refused"]);
    // The call-log line holds no error text. (The chat tool's own error logger, which predates this, does.)
    expect(JSON.stringify(lines)).not.toContain("upstream is down");
  });

  it("never logs the token or guest data", async () => {
    await callTools();
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain(TOKEN.slice(8));
    expect(raw).not.toContain(GUEST);
  });

  it("never writes upstream error text from a failing tool (#11909)", async () => {
    api.reservations.list.mockRejectedValueOnce(
      new Error("upstream echoed guest Zed Quillfeather")
    );
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
      })
    );
    await client.callTool({ name: "list_today_reservations", arguments: { venueId: "v1" } });
    expect(raw).toContain("list_today_reservations failed");
    expect(raw).not.toContain("Quillfeather");
  });
});
