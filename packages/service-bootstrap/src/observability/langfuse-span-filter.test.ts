import { describe, it, expect } from "vitest";
import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { shouldExportToLangfuse } from "./langfuse-span-filter.js";

function span(scope: string, attributes: Record<string, unknown> = {}): { otelSpan: ReadableSpan } {
  return {
    otelSpan: { instrumentationScope: { name: scope }, attributes } as unknown as ReadableSpan,
  };
}

// #11168: Langfuse's default filter drops a span whose scope is unknown and which has no
// gen_ai.* attribute, and the gen run span is exactly that. It carries the session id.
describe("shouldExportToLangfuse", () => {
  it("exports the gen run span that carries the session, user and metadata", () => {
    expect(shouldExportToLangfuse(span("mbe-agent-gen", { "langfuse.session.id": "conv-1" }))).toBe(
      true
    );
  });

  it("still exports what Langfuse's default filter exports", () => {
    expect(shouldExportToLangfuse(span("ai"))).toBe(true);
    expect(shouldExportToLangfuse(span("anything", { "gen_ai.system": "anthropic" }))).toBe(true);
  });

  it("still drops unrelated spans such as HTTP and database spans", () => {
    expect(shouldExportToLangfuse(span("@opentelemetry/instrumentation-http"))).toBe(false);
    expect(shouldExportToLangfuse(span("mbe-agent-gen-other"))).toBe(false);
  });
});
