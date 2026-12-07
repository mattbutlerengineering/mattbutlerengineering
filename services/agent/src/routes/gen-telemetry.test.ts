import { beforeEach, describe, expect, it, vi } from "vitest";

const { span, startActiveSpan, registerTelemetry } = vi.hoisted(() => {
  const span = {
    setAttribute: vi.fn(),
    recordException: vi.fn(),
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

import { conversationIdFromBody, registerGenTelemetry, withGenRunSpan } from "./gen-telemetry.js";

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

describe("registerGenTelemetry", () => {
  it("registers the OpenTelemetry integration once", () => {
    registerGenTelemetry();
    registerGenTelemetry();
    expect(registerTelemetry).toHaveBeenCalledTimes(1);
  });
});

describe("withGenRunSpan", () => {
  beforeEach(() => vi.clearAllMocks());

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

  it("omits the session id when the client sent none", async () => {
    await withGenRunSpan({ functionId: "form-fill", userId: "user-1" }, async () => undefined);

    const keys = span.setAttribute.mock.calls.map((c) => c[0]);
    expect(keys).not.toContain("langfuse.session.id");
  });

  it("records the error, ends the span and rethrows", async () => {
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
