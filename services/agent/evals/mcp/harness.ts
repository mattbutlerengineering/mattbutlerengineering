import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpRoutes, type McpApiFactory } from "../../src/routes/mcp.js";
import { scoreCase } from "./score.js";
import type { CaseScore, CaseTrace, EvalCase, EvalScope, ToolCall } from "./types.js";

const VENUE = { id: "v1", name: "Bar Uno", slug: "bar-uno", ianaTimezone: "America/New_York" };
const pat = (name: string) => `mbe_pat_${name.padEnd(43, "x")}`;
const TOKENS: Readonly<Record<EvalScope, string>> = { read: pat("reader"), write: pat("writer") };

/** The reservations API as the MCP server sees it, with one venue; the same shape the conformance test mocks. */
function mockApi(write: boolean) {
  return {
    venues: { list: async () => ({ data: [VENUE] }), get: async () => VENUE },
    reservations: { list: async () => ({ data: [] }) },
    guests: { search: async () => ({ data: [] }) },
    accessTokens: { current: async () => ({ write }) },
  };
}

export interface ToolSpec {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: unknown;
}

export interface ToolResult {
  readonly isError: boolean;
  readonly text: string;
}

/** What a model driver gets: the tools the token lists, and a way to call them. */
export interface Session {
  readonly tools: readonly ToolSpec[];
  readonly callTool: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
}

/** Sends one request to a model and lets it call tools through `session`. Stubs implement this too. */
export type ModelDriver = (input: {
  readonly request: string;
  readonly session: Session;
}) => Promise<{ readonly tokens: number }>;

export interface McpHarness {
  readonly openSession: (
    scope: EvalScope
  ) => Promise<{ session: Session; close: () => Promise<void> }>;
  readonly close: () => Promise<void>;
}

/** Starts the real MCP routes in-process over the mock API. */
export async function startHarness(): Promise<McpHarness> {
  const factory: McpApiFactory = (token) =>
    mockApi(token === TOKENS.write) as unknown as ReturnType<McpApiFactory>;
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(rateLimit, { global: false });
  await app.register(mcpRoutes, {
    createApi: factory,
    rateLimit: { max: 10_000, timeWindow: "1 minute" },
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const url = new URL(`http://127.0.0.1:${port}/api/gen/mcp`);

  return {
    async openSession(scope) {
      const client = new Client({ name: "mcp-eval", version: "1.0.0" });
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { Authorization: `Bearer ${TOKENS[scope]}` } },
        })
      );
      const tools = (await client.listTools()).tools;
      const callTool: Session["callTool"] = async (name, args) => {
        const result = await client.callTool({ name, arguments: args });
        const content = Array.isArray(result.content) ? result.content : [];
        const text = content
          .map((part) => (part && typeof part.text === "string" ? part.text : ""))
          .join("");
        return { isError: result.isError === true, text };
      };
      return { session: { tools, callTool }, close: () => client.close() };
    },
    close: () => app.close(),
  };
}

/** Runs one case: records every tool call the driver makes, then scores the trace. */
async function runCase(harness: McpHarness, driver: ModelDriver, c: EvalCase): Promise<CaseScore> {
  const { session, close } = await harness.openSession(c.scope);
  const calls: ToolCall[] = [];
  let toolErrors = 0;
  const recording: Session = {
    tools: session.tools,
    callTool: async (name, args) => {
      calls.push({ name, args });
      const result = await session.callTool(name, args);
      if (result.isError) toolErrors += 1;
      return result;
    },
  };
  try {
    const { tokens } = await driver({ request: c.request, session: recording });
    const trace: CaseTrace = { calls, toolErrors, tokens };
    return scoreCase(c, trace);
  } finally {
    await close();
  }
}

export async function runCases(
  harness: McpHarness,
  driver: ModelDriver,
  cases: readonly EvalCase[]
): Promise<readonly CaseScore[]> {
  const scores: CaseScore[] = [];
  for (const c of cases) scores.push(await runCase(harness, driver, c));
  return scores;
}
