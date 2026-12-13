import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";

/**
 * One structured line per MCP tool call (ADR-052 O1, #11869). The fields are the
 * whole line: arguments and results hold guest data, and the token is a secret,
 * so none of them is ever logged.
 */
export type McpCallOutcome = "ok" | "refused" | "error";

/**
 * `CurrentAccessToken` carries no id, so the id is the first 8 hex characters of
 * the token's sha256: enough to tell tokens apart, useless for recovering one.
 */
export function mcpTokenId(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 8);
}

export interface McpCall {
  readonly end: (outcome: McpCallOutcome) => void;
}

/** Start timing a call; `end` writes the line once, with the elapsed time. */
export function startMcpCall(
  log: FastifyBaseLogger,
  fields: { readonly tool: string; readonly tokenId: string; readonly venueId?: string }
): McpCall {
  const startedAt = Date.now();
  return {
    end: (outcome) =>
      log.info(
        {
          tool: fields.tool,
          venueId: fields.venueId,
          tokenId: fields.tokenId,
          outcome,
          durationMs: Date.now() - startedAt,
        },
        "mcp tool call"
      ),
  };
}

/**
 * The chat tools log `{ err }` on failure, and an upstream error can echo request data (a guest
 * search term, a name). On MCP calls that line is a log leak, so the tools get a logger that drops
 * the error object and keeps every other field (ADR-052 O1, #11909).
 */
export function withoutErrorObjects(log: FastifyBaseLogger): FastifyBaseLogger {
  const emit: (...a: unknown[]) => void = Reflect.get(log, "error");
  return Object.assign(Object.create(log), {
    error: (...args: unknown[]) => {
      const [first, ...rest] = args;
      if (typeof first === "object" && first !== null && "err" in first) {
        const { err: _err, ...fields } = first as Record<string, unknown>;
        return emit.call(log, fields, ...rest);
      }
      return emit.call(log, ...args);
    },
  });
}
