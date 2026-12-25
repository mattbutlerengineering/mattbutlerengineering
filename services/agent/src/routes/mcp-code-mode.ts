import type { FastifyBaseLogger } from "fastify";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ApiClient } from "./gen-tool-support.js";
import { refusalOf } from "./gen-tool-support.js";
import { startMcpCall } from "./mcp-call-log.js";
import { captureMcpToolError } from "./mcp-sentry.js";
import { mcpResult, mcpToolTitle } from "./mcp-result.js";
import { QuickJsSandboxRunner, type CodeSandboxRunner } from "../services/code-sandbox-runner.js";
import {
  DEFAULT_MAX_SUBREQUESTS,
  MAX_CODE_MODE_OUTPUT_BYTES,
  createVenueReadSdk,
  formatCodeModeOutput,
} from "../services/venue-read-sdk.js";

/**
 * Opt-in read-only `run_venue_query` on the remote MCP endpoint (ADR-081). The same QuickJS
 * sandbox and read SDK the in-app chat uses; off unless `MCP_CODE_MODE_ENABLED=true`.
 */
export const MCP_CODE_MODE_TOOL_NAME = "run_venue_query";

export function isMcpCodeModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MCP_CODE_MODE_ENABLED === "true";
}

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

// Compact on purpose: the full SDK `.d.ts` exceeds the ADR-052 T3 1,500-character ceiling.
const DESCRIPTION = [
  "Run a read-only JavaScript query in an isolated sandbox to join venue data in one call. Takes the venueId from list_venues.",
  "Write an async function body ending with `return <json-value>;`. Use Promise.all for parallel calls. No writes, network or Node globals; max 6 SDK calls, 1 s, 16 KB output. Guest email and phone are omitted.",
  "SDK: venue.reservations.{list,get}, venue.tables.list, venue.waitlist.list, venue.guests.{search,get,listLapsing}, venue.briefing.list, venue.availability.{slots,config}, venue.menus.{list,get}, venue.deposits.getStatus, venue.insights.{nightSummary,autopilotProposals}.",
].join("\n");

const CONFIG = {
  title: mcpToolTitle(MCP_CODE_MODE_TOOL_NAME),
  description: DESCRIPTION,
  inputSchema: z
    .object({
      venueId: z.string().min(1).max(64),
      code: z.string().min(1).max(8_000),
    })
    .strict(),
  annotations: READ_ONLY,
} as const;

const sharedRunner: CodeSandboxRunner = new QuickJsSandboxRunner();

export interface McpCodeModeOptions {
  readonly api: ApiClient;
  readonly log: FastifyBaseLogger;
  readonly tokenId: string;
  readonly runner?: CodeSandboxRunner | undefined;
}

export function registerMcpCodeModeTool(server: McpServer, options: McpCodeModeOptions): void {
  const runner = options.runner ?? sharedRunner;
  server.registerTool(
    MCP_CODE_MODE_TOOL_NAME,
    CONFIG,
    async ({ venueId, code }: { venueId: string; code: string }) => {
      const call = startMcpCall(options.log, {
        tool: MCP_CODE_MODE_TOOL_NAME,
        tokenId: options.tokenId,
        venueId,
      });
      let timeZone: string;
      try {
        timeZone = (await options.api.venues.get(venueId)).ianaTimezone;
      } catch (err) {
        captureMcpToolError(err, MCP_CODE_MODE_TOOL_NAME, venueId);
        const refusal = refusalOf(err);
        call.end(refusal ? "refused" : "error");
        return mcpResult(
          { error: refusal?.detail ?? "Couldn't reach the venue right now. Try again shortly." },
          true
        );
      }
      try {
        const sdk = createVenueReadSdk({
          api: options.api,
          venueId,
          timeZone,
          maxSubrequests: DEFAULT_MAX_SUBREQUESTS,
        });
        const result = await runner.run(code, { globals: { venue: sdk.venue } });
        if (!result.ok) {
          const errorCode = result.error?.code ?? "runtime_error";
          call.end("error");
          return mcpResult(
            {
              errorCode,
              error: formatCodeModeOutput(
                { error: result.error?.message ?? "Query failed.", code: errorCode },
                MAX_CODE_MODE_OUTPUT_BYTES,
                true
              ).text,
            },
            true
          );
        }
        const formatted = formatCodeModeOutput(result.value, MAX_CODE_MODE_OUTPUT_BYTES, false);
        call.end("ok");
        return mcpResult({
          ok: true,
          subrequests: sdk.subrequestCount(),
          truncated: formatted.truncated,
          output: formatted.text,
        });
      } catch (err) {
        captureMcpToolError(err, MCP_CODE_MODE_TOOL_NAME, venueId);
        call.end("error");
        return mcpResult({ error: "The query could not be run." }, true);
      }
    }
  );
}
