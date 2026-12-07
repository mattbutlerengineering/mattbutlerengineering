import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenTelemetry } from "@ai-sdk/otel";
import { streamText } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { genTelemetryOptions } from "./gen-telemetry.js";

// Runs the real AI SDK and @ai-sdk/otel, so an upgrade that stops honouring the
// record flags fails here instead of leaking guest text to the OTLP endpoint.
const PROMPT = "Book a table for Ada Lovelace, 555-0100";
const REPLY = "Booked Ada Lovelace at 7pm";

async function everythingWrittenToSpans(): Promise<string> {
  const written: unknown[] = [];
  const span = {
    setAttribute: (...args: unknown[]) => (written.push(args), span),
    setAttributes: (...args: unknown[]) => (written.push(args), span),
    addEvent: (...args: unknown[]) => (written.push(args), span),
    recordException: (...args: unknown[]) => void written.push(args),
    setStatus: () => span,
    updateName: () => span,
    end: () => {},
    isRecording: () => true,
    spanContext: () => ({ traceId: "1".repeat(32), spanId: "1".repeat(16), traceFlags: 1 }),
  };
  const tracer = {
    startSpan: (...args: unknown[]) => (written.push(args.slice(0, 2)), span),
    startActiveSpan: () => span,
  };
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: REPLY },
          { type: "text-end", id: "t" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    }),
  });

  const result = streamText({
    model,
    system: PROMPT,
    messages: [{ role: "user", content: PROMPT }],
    telemetry: {
      ...genTelemetryOptions("form-fill"),
      integrations: new OpenTelemetry({ tracer: tracer as never }),
    },
  });
  await result.consumeStream();
  await new Promise((resolve) => setImmediate(resolve));
  return JSON.stringify(written);
}

describe("chat text in AI SDK spans", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("holds no prompt or response text without Langfuse keys", async () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");

    const written = await everythingWrittenToSpans();

    expect(written).toContain("form-fill");
    expect(written).not.toContain("Ada Lovelace");
  });

  it("holds both when Langfuse is enabled", async () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-lf-test");

    const written = await everythingWrittenToSpans();

    expect(written).toContain(PROMPT);
    expect(written).toContain(REPLY);
  });
});
