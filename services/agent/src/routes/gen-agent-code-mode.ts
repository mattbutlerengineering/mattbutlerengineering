/**
 * `run_venue_query` — Tier 2 read-only QuickJS WASM Code Mode tool (#12948).
 *
 * Gated behind `BOT_CODE_MODE_ENABLED` (default `false`). When disabled, the
 * chat tool surface is 100% untouched.
 */
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { NO_VENUE, type ApiClient } from "./gen-tool-support.js";
import { QuickJsSandboxRunner, type CodeSandboxRunner } from "../services/code-sandbox-runner.js";
import {
  DEFAULT_MAX_SUBREQUESTS,
  MAX_CODE_MODE_OUTPUT_BYTES,
  VENUE_READ_SDK_DTS,
  createVenueReadSdk,
  formatCodeModeOutput,
} from "../services/venue-read-sdk.js";

export const CODE_MODE_TOOL_NAME = "run_venue_query";

const MAX_CODE_CHARS = 8_000;

export function isCodeModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BOT_CODE_MODE_ENABLED === "true";
}

const CODE_MODE_TOOL_DESCRIPTION = [
  "Run a read-only JavaScript query inside an isolated QuickJS WASM sandbox to join/filter venue data in a single turn (bookings, tables, waitlist, guests, briefing, deposits, menus, availability, insights).",
  "When a question combines more than one kind of data (such as guests and tables), use this instead of calling several read tools.",
  "Write an async function body ending with `return <json-value>;`. Use Promise.all for parallel calls. Zero writes, network, or Node globals exist.",
  "",
  VENUE_READ_SDK_DTS,
].join("\n");

const sharedSandboxRunner: CodeSandboxRunner = new QuickJsSandboxRunner();

export interface CreateCodeModeToolOptions {
  readonly api: ApiClient;
  readonly venueId?: string | undefined;
  readonly timeZone?: string | undefined;
  readonly log: FastifyBaseLogger;
  readonly runner?: CodeSandboxRunner | undefined;
  readonly maxSubrequests?: number | undefined;
  readonly maxOutputBytes?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly memoryLimitBytes?: number | undefined;
}

export function createCodeModeTool(options: CreateCodeModeToolOptions): ToolSet {
  const runner = options.runner ?? sharedSandboxRunner;
  const maxSubrequests = options.maxSubrequests ?? DEFAULT_MAX_SUBREQUESTS;
  const maxOutputBytes = options.maxOutputBytes ?? MAX_CODE_MODE_OUTPUT_BYTES;

  return {
    [CODE_MODE_TOOL_NAME]: tool({
      description: CODE_MODE_TOOL_DESCRIPTION,
      inputSchema: z.object({
        code: z
          .string()
          .min(1)
          .max(MAX_CODE_CHARS)
          .describe(
            "JavaScript async function body using read-only `venue.*`; end with `return ...;`"
          ),
      }),
      execute: async ({ code }, { abortSignal }) => {
        if (!options.venueId) return NO_VENUE;

        const sdk = createVenueReadSdk({
          api: options.api,
          venueId: options.venueId,
          timeZone: options.timeZone,
          maxSubrequests,
        });

        options.log.info({ venueId: options.venueId }, "run_venue_query tool called");
        const result = await runner.run(code, {
          globals: { venue: sdk.venue },
          timeoutMs: options.timeoutMs,
          memoryLimitBytes: options.memoryLimitBytes,
          signal: abortSignal,
        });

        if (!result.ok) {
          const formatted = formatCodeModeOutput(
            {
              error: result.error?.message ?? "Query failed.",
              code: result.error?.code ?? "runtime_error",
            },
            maxOutputBytes,
            true
          );
          options.log.warn(
            {
              venueId: options.venueId,
              errorCode: result.error?.code,
              subrequests: sdk.subrequestCount(),
              durationMs: result.durationMs,
            },
            "run_venue_query failed"
          );
          return {
            ok: false,
            errorCode: result.error?.code ?? "runtime_error",
            subrequests: sdk.subrequestCount(),
            durationMs: result.durationMs,
            truncated: formatted.truncated,
            output: formatted.text,
          };
        }

        const formatted = formatCodeModeOutput(result.value, maxOutputBytes, false);
        options.log.info(
          {
            venueId: options.venueId,
            subrequests: sdk.subrequestCount(),
            durationMs: result.durationMs,
            truncated: formatted.truncated,
          },
          "run_venue_query completed"
        );
        return {
          ok: true,
          subrequests: sdk.subrequestCount(),
          durationMs: result.durationMs,
          truncated: formatted.truncated,
          output: formatted.text,
        };
      },
    }),
  };
}
