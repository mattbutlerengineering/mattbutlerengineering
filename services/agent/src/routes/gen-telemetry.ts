import { OpenTelemetry } from "@ai-sdk/otel";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { registerTelemetry } from "ai";
import { z } from "zod";

/**
 * Chat tracing for Langfuse (#11168). Spans reach Langfuse through the
 * LangfuseSpanProcessor that service-bootstrap installs when LANGFUSE_PUBLIC_KEY
 * is set.
 *
 * Privacy: the tracer is NOT a no-op without Langfuse. With OTEL_EXPORTER_OTLP_ENDPOINT
 * set, spans still go to that endpoint (Grafana). So without LANGFUSE_PUBLIC_KEY the AI
 * SDK integration is not registered, record flags are off and error text is left off
 * the run span; the run span itself (ids and form name) is still exported. With the
 * key set, prompt and response text goes to Langfuse only: service-bootstrap strips it,
 * and recorded errors, from the OTLP copy (#11646, chat-content-redaction.ts).
 */

function isLangfuseEnabled(): boolean {
  return Boolean(process.env.LANGFUSE_PUBLIC_KEY);
}

/** AI SDK telemetry settings for one model call. Both record flags default to on, so always send them. */
export function genTelemetryOptions(functionId?: string) {
  const record = isLangfuseEnabled();
  return { functionId, recordInputs: record, recordOutputs: record };
}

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

/** With Langfuse on, makes every AI SDK call emit OpenTelemetry spans. Safe to call more than once. */
export function registerGenTelemetry(): void {
  if (registered || !isLangfuseEnabled()) return;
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
export function withGenRunSpan<T>(
  telemetry: GenRunTelemetry,
  /** Gets the turn's Langfuse trace id; undefined without Langfuse, as nothing can be scored. */
  run: (traceId?: string) => Promise<T>
): Promise<T> {
  return tracer.startActiveSpan(`gen.${telemetry.functionId}`, async (span) => {
    if (telemetry.conversationId) {
      span.setAttribute("langfuse.session.id", telemetry.conversationId);
    }
    if (telemetry.userId) span.setAttribute("langfuse.user.id", telemetry.userId);
    // Lets a turn be filtered by form and venue in Langfuse.
    span.setAttribute("langfuse.trace.metadata.form", telemetry.functionId);
    if (telemetry.venueId) span.setAttribute("langfuse.trace.metadata.venueId", telemetry.venueId);
    try {
      return await run(isLangfuseEnabled() ? span.spanContext().traceId : undefined);
    } catch (err) {
      // Provider and tool errors can quote chat text, so only Langfuse setups get it.
      if (isLangfuseEnabled()) {
        span.recordException(err instanceof Error ? err : new Error(String(err)));
      }
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally {
      span.end();
    }
  });
}
