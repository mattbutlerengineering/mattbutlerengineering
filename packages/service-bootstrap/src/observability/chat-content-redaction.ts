import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace-base";
import { APP_EXPORTED_SCOPES } from "./langfuse-span-filter.js";

/** Tracer scopes of `@ai-sdk/otel` (current and legacy integration). */
const AI_SDK_SCOPES: ReadonlySet<string> = new Set(["gen_ai", "ai"]);

/**
 * An allowlist, so an attribute a later AI SDK adds stays out until it is listed here.
 * Never list one that can quote a prompt, a response, a tool payload or a header.
 */
export const METADATA_KEYS: ReadonlySet<string> = new Set([
  "error.type",
  "http.response.status_code",
  "server.address",
  "server.port",
  "gen_ai.agent.name",
  "gen_ai.execute_tool.duration",
  "gen_ai.operation.name",
  "gen_ai.output.type",
  "gen_ai.provider.name",
  "gen_ai.request.frequency_penalty",
  "gen_ai.request.max_tokens",
  "gen_ai.request.model",
  "gen_ai.request.presence_penalty",
  "gen_ai.request.seed",
  "gen_ai.request.stream",
  "gen_ai.request.temperature",
  "gen_ai.request.top_k",
  "gen_ai.request.top_p",
  "gen_ai.response.finish_reasons",
  "gen_ai.response.id",
  "gen_ai.response.model",
  "gen_ai.tool.call.id",
  "gen_ai.tool.name",
  "gen_ai.tool.type",
  "langfuse.session.id",
  "langfuse.user.id",
  "langfuse.trace.metadata.form",
  "langfuse.trace.metadata.venueId",
]);

/** Numeric families: token counts and timings. */
const METADATA_PREFIXES: readonly string[] = ["gen_ai.client.", "gen_ai.usage."];

function isMetadataKey(key: string): boolean {
  return METADATA_KEYS.has(key) || METADATA_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function isChatSpan(span: ReadableSpan): boolean {
  const { name } = span.instrumentationScope;
  return AI_SDK_SCOPES.has(name) || APP_EXPORTED_SCOPES.has(name);
}

/**
 * A copy of a chat span without anything that can hold chat text: unlisted
 * attributes, events (recorded exceptions) and the status message. The original
 * is shared with the other span processors, so it is never changed.
 */
function withoutChatContent(span: ReadableSpan): ReadableSpan {
  if (!isChatSpan(span)) return span;
  return {
    name: span.name,
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    status: { code: span.status.code },
    attributes: Object.fromEntries(
      Object.entries(span.attributes).filter(([key]) => isMetadataKey(key))
    ),
    links: span.links,
    events: [],
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
}

/** Wraps an exporter whose destination must never receive chat text (#11646). */
export function redactChatContent(exporter: SpanExporter): SpanExporter {
  return {
    export: (spans, resultCallback) =>
      exporter.export(spans.map(withoutChatContent), resultCallback),
    shutdown: () => exporter.shutdown(),
    forceFlush: async () => exporter.forceFlush?.(),
  };
}
