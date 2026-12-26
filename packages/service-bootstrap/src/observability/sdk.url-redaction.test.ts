import { describe, it, expect, vi } from "vitest";

vi.mock("@opentelemetry/sdk-node", () => ({
  NodeSDK: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.start = vi.fn();
  }),
}));
vi.mock("@fastify/otel", () => ({ FastifyOtelInstrumentation: vi.fn() }));
vi.mock("@opentelemetry/instrumentation-http", () => ({ HttpInstrumentation: vi.fn() }));

import { FastifyOtelInstrumentation } from "@fastify/otel";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { initTelemetry } from "./sdk.js";

describe("initTelemetry — span URL attributes", () => {
  vi.stubEnv("OTEL_SDK_DISABLED", "false");
  vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318");
  initTelemetry({ serviceName: "test" });
  // Read at collection time: the config clears mock calls before each test.
  const httpConfig = vi.mocked(HttpInstrumentation).mock.calls[0]?.[0];
  const fastifyConfig = vi.mocked(FastifyOtelInstrumentation).mock.calls[0]?.[0];

  it("redacts link tokens on the HTTP server span", () => {
    const hook = httpConfig?.startIncomingSpanHook;

    expect(hook?.({ url: "/public/v1/feedback/abc?token=def" } as never)).toEqual({
      "url.path": "/public/v1/feedback/[redacted]",
      "url.query": "token=[redacted]",
    });
    expect(hook?.({ url: "/api/v1/venues?limit=1" } as never)).toEqual({
      "url.path": "/api/v1/venues",
    });
  });

  it("redacts a token that follows a second question mark", () => {
    const hook = httpConfig?.startIncomingSpanHook;

    expect(hook?.({ url: "/api/v1/venues?next=/x?token=def" } as never)).toEqual({
      "url.path": "/api/v1/venues",
      "url.query": "next=/x?token=[redacted]",
    });
  });

  it("redacts link tokens on the Fastify request span", () => {
    const hook = fastifyConfig?.requestHook;
    const setAttribute = vi.fn();

    hook?.({ setAttribute } as never, { url: "/public/v1/proposals/abc/accept" } as never);

    expect(setAttribute).toHaveBeenCalledWith("url.path", "/public/v1/proposals/[redacted]/accept");
  });
});
