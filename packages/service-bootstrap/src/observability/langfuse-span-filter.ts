import { isDefaultExportSpan } from "@langfuse/otel";
import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";

/**
 * Tracer scope of the agent's gen run span (`services/agent/src/routes/gen-telemetry.ts`).
 * It carries the Langfuse session, user and metadata attributes, but has no `gen_ai.*`
 * attribute and an unknown scope, so Langfuse's default filter would drop it (#11168).
 */
export const APP_EXPORTED_SCOPES: ReadonlySet<string> = new Set(["mbe-agent-gen"]);

/** Langfuse's default export filter, plus the app's own scopes that carry trace attributes. */
export function shouldExportToLangfuse({ otelSpan }: { otelSpan: ReadableSpan }): boolean {
  return (
    APP_EXPORTED_SCOPES.has(otelSpan.instrumentationScope.name) || isDefaultExportSpan(otelSpan)
  );
}
