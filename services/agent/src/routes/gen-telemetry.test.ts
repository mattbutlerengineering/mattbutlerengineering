import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { span, startActiveSpan, registerTelemetry } = vi.hoisted(() => {
  const span = {
    setAttribute: vi.fn(),
    recordException: vi.fn(),
    spanContext: vi.fn(() => ({ traceId: "0af7651916cd43dd8448eb211c80319c" })),
    setStatus: vi.fn(),
    end: vi.fn(),
  };
  return {
    span,
    startActiveSpan: vi.fn(async (_name: string, fn: (s: typeof span) => Promise<unknown>) =>
      fn(span)
    ),
    registerTelemetry: vi.fn(),
  };
});

vi.mock("@opentelemetry/api", () => ({
  trace: { getTracer: () => ({ startActiveSpan }) },
  SpanStatusCode: { ERROR: 2 },
}));
vi.mock("ai", () => ({ registerTelemetry }));
vi.mock("@ai-sdk/otel", () => ({ OpenTelemetry: class OpenTelemetry {} }));

import {
  conversationIdFromBody,
  genTelemetryOptions,
  registerGenTelemetry,
  venueIdOf,
  withGenRunSpan,
} from "./gen-telemetry.js";

const UUID = "3f1c2a52-6a52-4d7e-9a53-0d2f4b8f1a10";

describe("conversationIdFromBody", () => {
  it("returns a valid uuid", () => {
    expect(conversationIdFromBody({ conversationId: UUID, messages: [] })).toBe(UUID);
  });

  it.each([
    ["missing", {}],
    ["not a string", { conversationId: 7 }],
    ["not a uuid", { conversationId: "abc" }],
    ["body is not an object", "text"],
    ["body is null", null],
  ])("returns undefined when %s, never rejecting the request", (_label, body) => {
    expect(conversationIdFromBody(body)).toBeUndefined();
  });
});

// Chat text can hold guest names and phone numbers, and spans also go to the OTLP
// endpoint (Grafana), so without Langfuse nothing may record it.
describe("genTelemetryOptions", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("records no prompt or response text without Langfuse keys", () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");

    expect(genTelemetryOptions("form-fill")).toEqual({
      functionId: "form-fill",
      recordInputs: false,
      recordOutputs: false,
    });
  });

  it("records prompt and response text when Langfuse is enabled", () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-lf-test");

    expect(genTelemetryOptions("form-fill")).toEqual({
      functionId: "form-fill",
      recordInputs: true,
      recordOutputs: true,
    });
  });

  it("still turns recording off for a call with no functionId", () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");

    expect(genTelemetryOptions()).toMatchObject({ recordInputs: false, recordOutputs: false });
  });
});

describe("registerGenTelemetry", () => {
  afterEach(() => vi.unstubAllEnvs());

  // Provider and tool errors can quote chat text, and the record flags do not cover them.
  it("does not register the integration without Langfuse keys", () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");
    registerGenTelemetry();
    expect(registerTelemetry).not.toHaveBeenCalled();
  });

  it("registers the OpenTelemetry integration once when Langfuse is enabled", () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-lf-test");
    registerGenTelemetry();
    registerGenTelemetry();
    expect(registerTelemetry).toHaveBeenCalledTimes(1);
  });
});

describe("venueIdOf", () => {
  it("reads a venue id from the parsed body", () => {
    expect(venueIdOf({ venueId: "venue-1", messages: [] })).toBe("venue-1");
  });

  it.each([
    ["missing", {}],
    ["empty", { venueId: "" }],
    ["not a string", { venueId: 3 }],
    ["null body", null],
  ])("returns undefined when the venue id is %s", (_name, body) => {
    expect(venueIdOf(body)).toBeUndefined();
  });
});

describe("withGenRunSpan", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("tags the run span with Langfuse session and user ids", async () => {
    const result = await withGenRunSpan(
      { functionId: "form-fill", conversationId: UUID, userId: "user-1" },
      async () => "done"
    );

    expect(result).toBe("done");
    expect(startActiveSpan.mock.calls[0]![0]).toBe("gen.form-fill");
    expect(span.setAttribute).toHaveBeenCalledWith("langfuse.session.id", UUID);
    expect(span.setAttribute).toHaveBeenCalledWith("langfuse.user.id", "user-1");
    expect(span.end).toHaveBeenCalledTimes(1);
  });

  it("records the form and venue as Langfuse trace metadata so a turn can be filtered (#11168)", async () => {
    await withGenRunSpan({ functionId: "form-fill", venueId: "venue-1" }, async () => undefined);

    expect(span.setAttribute).toHaveBeenCalledWith("langfuse.trace.metadata.form", "form-fill");
    expect(span.setAttribute).toHaveBeenCalledWith("langfuse.trace.metadata.venueId", "venue-1");
  });

  it("omits the venue metadata when the route has none", async () => {
    await withGenRunSpan({ functionId: "form-fill" }, async () => undefined);

    const keys = span.setAttribute.mock.calls.map((c) => c[0]);
    expect(keys).toContain("langfuse.trace.metadata.form");
    expect(keys).not.toContain("langfuse.trace.metadata.venueId");
  });

  it("omits the session id when the client sent none", async () => {
    await withGenRunSpan({ functionId: "form-fill", userId: "user-1" }, async () => undefined);

    const keys = span.setAttribute.mock.calls.map((c) => c[0]);
    expect(keys).not.toContain("langfuse.session.id");
  });

  it("marks the span failed without the error text when Langfuse is off", async () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");
    const boom = new Error("Value: guest Ada, 555-0100");

    await expect(
      withGenRunSpan({ functionId: "form-fill" }, async () => {
        throw boom;
      })
    ).rejects.toBe(boom);

    expect(span.recordException).not.toHaveBeenCalled();
    expect(span.setStatus).toHaveBeenCalledWith({ code: 2 });
    expect(span.end).toHaveBeenCalledTimes(1);
  });

  it("hands the run its trace id when Langfuse is enabled (#11649)", async () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-lf-test");
    const run = vi.fn(async () => undefined);

    await withGenRunSpan({ functionId: "form-fill" }, run);

    expect(run).toHaveBeenCalledWith("0af7651916cd43dd8448eb211c80319c");
  });

  it("hands out no trace id when Langfuse is off, as nothing can be scored", async () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");
    const run = vi.fn(async () => undefined);

    await withGenRunSpan({ functionId: "form-fill" }, run);

    expect(run).toHaveBeenCalledWith(undefined);
  });

  it("records the error, ends the span and rethrows", async () => {
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-lf-test");
    const boom = new Error("model down");

    await expect(
      withGenRunSpan({ functionId: "form-fill" }, async () => {
        throw boom;
      })
    ).rejects.toBe(boom);

    expect(span.recordException).toHaveBeenCalledWith(boom);
    expect(span.setStatus).toHaveBeenCalledWith({ code: 2 });
    expect(span.end).toHaveBeenCalledTimes(1);
  });
});
