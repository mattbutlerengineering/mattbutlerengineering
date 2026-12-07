import { OpenTelemetry } from "@ai-sdk/otel";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { registerTelemetry } from "ai";
import { z } from "zod";

/**
 * Chat tracing for Langfuse (#11168). Spans reach Langfuse through the
 * LangfuseSpanProcessor that service-bootstrap installs when LANGFUSE_PUBLIC_KEY
 * is set. With no keys the global tracer is a no-op, so none of this costs anything.
 */

export interface GenRunTelemetry {
  /** Names the run in Langfuse, e.g. the route's cost-log label. */
  readonly functionId: string;
  /** Groups the turns of one chat into one Langfuse session. */
  readonly conversationId?: string;
  readonly userId?: string;
  /** The venue the turn ran for, when the route's body names one. */
  readonly venueId?: string;
}

const ConversationIdSchema = z.object({ conversationId: z.uuid() });

/**
 * Reads the optional conversation id the chat client sends. Telemetry must never
 * break a chat, so a missing or malformed id yields undefined instead of a 400.
 */
export function conversationIdFromBody(body: unknown): string | undefined {
  const result = ConversationIdSchema.safeParse(body);
  return result.success ? result.data.conversationId : undefined;
}

/** The venue id a route's parsed body carries, if any; routes without one have no venue to tag. */
export function venueIdOf(parsed: unknown): string | undefined {
  const venueId = (parsed as { venueId?: unknown } | null)?.venueId;
  return typeof venueId === "string" && venueId !== "" ? venueId : undefined;
}

let registered = false;

/** Makes every AI SDK call emit OpenTelemetry spans. Safe to call more than once. */
export function registerGenTelemetry(): void {
  if (registered) return;
  registered = true;
  registerTelemetry(new OpenTelemetry());
}

// This scope name is on the Langfuse export allowlist in
// packages/service-bootstrap/src/observability/langfuse-span-filter.ts; keep them equal.
const tracer = trace.getTracer("mbe-agent-gen");

/**
 * Runs one chat turn inside a root span carrying Langfuse's session and user ids,
 * so the AI SDK's child spans group under the conversation.
 */
export function withGenRunSpan<T>(telemetry: GenRunTelemetry, run: () => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(`gen.${telemetry.functionId}`, async (span) => {
    if (telemetry.conversationId) {
      span.setAttribute("langfuse.session.id", telemetry.conversationId);
    }
    if (telemetry.userId) span.setAttribute("langfuse.user.id", telemetry.userId);
    // Lets a turn be filtered by form and venue in Langfuse.
    span.setAttribute("langfuse.trace.metadata.form", telemetry.functionId);
    if (telemetry.venueId) span.setAttribute("langfuse.trace.metadata.venueId", telemetry.venueId);
    try {
      return await run();
    } catch (err) {
      span.recordException(err instanceof Error ? err : new Error(String(err)));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally {
      span.end();
    }
  });
}
