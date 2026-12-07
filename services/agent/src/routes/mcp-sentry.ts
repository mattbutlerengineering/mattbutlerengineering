import { captureHandledError } from "@mbe/sentry/node";
import { refusalOf } from "./gen-tool-support.js";

/**
 * Reports an unexpected MCP tool failure to Sentry (#11146), tagged with the tool
 * and, when known, the venue. A refusal (the reservations API answering 4xx) is an
 * expected answer to the caller, not a fault, so it is never captured. Tags carry
 * ids only: no guest names, no tokens.
 *
 * Uses `captureHandledError` rather than `captureRequestError`: the MCP transport
 * has already hijacked the reply, and `captureRequestError` needs a live reply to
 * flag and exists to feed the 5xx error handler.
 */
export function captureMcpToolError(err: unknown, tool: string, venueId?: string): void {
  if (refusalOf(err)) return;
  captureHandledError(err, { tool, ...(venueId ? { venueId } : {}) });
}
