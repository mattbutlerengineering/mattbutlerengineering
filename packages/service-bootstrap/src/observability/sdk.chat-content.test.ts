import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SpanStatusCode, trace } from "@opentelemetry/api";

// Chat text can hold guest names and phone numbers: Langfuse may receive it, the
// OTLP endpoint (Grafana) may not (#11646). Mocks nothing in the OTel stack: both
// exporters send to local servers and the assertions read what arrived.

/** The AI SDK's content attributes (`@ai-sdk/otel`), each tagged with a marker. */
const CHAT_CONTENT = {
  "gen_ai.input.messages": "CHAT-prompt",
  "gen_ai.output.messages": "CHAT-response",
  "gen_ai.system_instructions": "CHAT-system",
  "gen_ai.tool.definitions": "CHAT-tool-definitions",
  "gen_ai.tool.call.arguments": "CHAT-tool-arguments",
  "gen_ai.tool.call.result": "CHAT-tool-result",
  "ai.response.providerMetadata": "CHAT-provider-metadata",
  "ai.prompt.toolChoice": "CHAT-tool-choice",
  "ai.value": "CHAT-embedded-value",
  // A key a later SDK version might add: unknown AI SDK keys must not leak.
  "gen_ai.some.future.attribute": "CHAT-future",
} as const;

const ERROR_TEXT = "CHAT-error-text";

const METADATA = {
  "gen_ai.operation.name": "chat",
  "gen_ai.request.model": "model-under-test",
  "gen_ai.usage.input_tokens": 12,
  "langfuse.session.id": "session-under-test",
  "langfuse.trace.metadata.form": "form-under-test",
  "http.response.status_code": 529,
} as const;

interface Sink {
  readonly url: string;
  readonly server: Server;
  readonly traces: () => string;
}

async function startSink(): Promise<Sink> {
  let received: readonly string[] = [];
  const server = createServer((req, res) => {
    let chunks: readonly Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      chunks = [...chunks, chunk];
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const body = req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw;
      if (req.url?.endsWith("/v1/traces")) received = [...received, body.toString("utf8")];
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, server, traces: () => received.join("\n") };
}

function emitChatSpans(): void {
  const aiTracer = trace.getTracer("gen_ai");
  const chat = aiTracer.startSpan("chat model-under-test", {
    // The SDK writes content as JSON, which Langfuse's media handling parses.
    attributes: {
      ...METADATA,
      ...Object.fromEntries(
        Object.entries(CHAT_CONTENT).map(([key, marker]) => [key, JSON.stringify([marker])])
      ),
    },
  });
  chat.recordException(new Error(ERROR_TEXT));
  chat.setStatus({ code: SpanStatusCode.ERROR, message: ERROR_TEXT });
  chat.end();

  const run = trace.getTracer("mbe-agent-gen").startSpan("gen.form-under-test");
  run.recordException(new Error(ERROR_TEXT));
  run.end();

  const other = trace.getTracer("other-scope").startSpan("db-query");
  other.setAttribute("db.system", "postgresql");
  other.recordException(new Error("connection reset"));
  other.end();
}

describe("chat text in trace export (#11646)", () => {
  const originalEnv = process.env;
  let otlp: Sink;
  let langfuse: Sink;

  beforeAll(async () => {
    otlp = await startSink();
    langfuse = await startSink();
    process.env = Object.fromEntries(
      Object.entries(originalEnv).filter(
        ([key]) => !key.startsWith("OTEL_") && !key.startsWith("LANGFUSE_")
      )
    );
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = otlp.url;
    process.env.OTEL_EXPORTER_OTLP_PROTOCOL = "http/json";
    process.env.LANGFUSE_PUBLIC_KEY = "pk-lf-test";
    process.env.LANGFUSE_SECRET_KEY = "sk-lf-test";
    process.env.LANGFUSE_BASE_URL = langfuse.url;
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    const { initTelemetry } = await import("./sdk.js");
    const sdk = initTelemetry({ serviceName: "chat-content-test" });
    sdk.start();
    emitChatSpans();
    await sdk.shutdown();
  });

  afterAll(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
    otlp.server.close();
    langfuse.server.close();
  });

  it("sends no prompt or response text to the OTLP endpoint", () => {
    expect(otlp.traces()).toContain("chat model-under-test");
    for (const [key, marker] of Object.entries(CHAT_CONTENT)) {
      expect(otlp.traces()).not.toContain(key);
      expect(otlp.traces()).not.toContain(marker);
    }
    // Error messages can quote chat text, on either of the chat span scopes.
    expect(otlp.traces()).not.toContain(ERROR_TEXT);
  });

  it("still sends prompt and response text to Langfuse", () => {
    for (const [key, marker] of Object.entries(CHAT_CONTENT)) {
      expect(langfuse.traces()).toContain(key);
      expect(langfuse.traces()).toContain(marker);
    }
    expect(langfuse.traces()).toContain(ERROR_TEXT);
  });

  it("still sends every other span attribute to the OTLP endpoint", () => {
    for (const [key, value] of Object.entries(METADATA)) {
      expect(otlp.traces()).toContain(key);
      expect(otlp.traces()).toContain(String(value));
    }
    expect(otlp.traces()).toContain("gen.form-under-test");
    expect(otlp.traces()).toContain("db.system");
    expect(otlp.traces()).toContain("connection reset");
    // The failed chat span is still marked failed.
    expect(otlp.traces()).toContain(`"code":${SpanStatusCode.ERROR}`);
  });
});
