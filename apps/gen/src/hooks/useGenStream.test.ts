import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useGenStream } from "./useGenStream.js";

/* ── Mocks ──────────────────────────────────────────────────── */

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ accessToken: "test-token-123" }),
}));

// Mock flatToTree to return a simple spec from accumulated elements
vi.mock("@json-render/react", () => ({
  flatToTree: (elements: unknown[]) => ({ type: "root", children: elements }),
}));

const mockStreamNDJSON = vi.fn();

vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (...args: unknown[]) => mockStreamNDJSON(...args),
}));

beforeEach(() => {
  mockStreamNDJSON.mockReset();
});

/* ── Helpers ────────────────────────────────────────────────── */

async function* asyncGen<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

async function* asyncGenError(msg: string): AsyncGenerator<never> {
  yield* [] as never[]; // satisfy require-yield
  throw new Error(msg);
}

describe("useGenStream", () => {
  it("sends POST with prompt and auth header via streamNDJSON", async () => {
    mockStreamNDJSON.mockReturnValue(asyncGen([]));

    const { result } = renderHook(() => useGenStream({ api: "/api/gen" }));

    await act(async () => {
      await result.current.send("Hello world");
    });

    expect(mockStreamNDJSON).toHaveBeenCalledOnce();
    const callArgs = mockStreamNDJSON.mock.calls[0]?.[0];
    expect(callArgs.url).toBe("/api/gen");
    expect(callArgs.body).toEqual({ prompt: "Hello world", context: undefined });
    expect(callArgs.headers).toEqual({
      Authorization: "Bearer test-token-123",
    });
  });

  it("merges extra body fields (e.g. target) into the request body", async () => {
    mockStreamNDJSON.mockReturnValue(asyncGen([]));

    const { result } = renderHook(() => useGenStream({ api: "/api/gen" }));

    await act(async () => {
      await result.current.send(
        "Refine",
        { subtree: 1 },
        { target: { key: "card", type: "Stack" } }
      );
    });

    expect(mockStreamNDJSON.mock.calls[0]?.[0].body).toEqual({
      prompt: "Refine",
      context: { subtree: 1 },
      target: { key: "card", type: "Stack" },
    });
  });

  it("parses NDJSON elements and builds spec incrementally", async () => {
    // Real elements are @json-render/core FlatElements — keyed by `key` (+
    // optional `parentKey`), not `id`. flatToTree is mocked in this file, so
    // these field names aren't exercised by the mock, but the fixtures should
    // still model what the server actually sends (see gen-ui.test.ts).
    const elements = [
      { type: "heading", props: { children: "Title" }, key: "root-1" },
      { type: "paragraph", props: { children: "Body" }, key: "child-1", parentKey: "root-1" },
    ];
    mockStreamNDJSON.mockReturnValue(asyncGen(elements));

    const { result } = renderHook(() => useGenStream({ api: "/api/gen" }));

    await act(async () => {
      await result.current.send("Generate something");
    });

    expect(result.current.spec).not.toBeNull();
    expect(result.current.rawLines).toHaveLength(2);
    expect(result.current.isStreaming).toBe(false);
  });

  it("calls onComplete with final spec and raw lines", async () => {
    const elements = [{ type: "text", props: { children: "Hello" }, key: "root-1" }];
    mockStreamNDJSON.mockReturnValue(asyncGen(elements));

    const onComplete = vi.fn();
    const { result } = renderHook(() => useGenStream({ api: "/api/gen", onComplete }));

    await act(async () => {
      await result.current.send("Test prompt");
    });

    expect(onComplete).toHaveBeenCalledOnce();
    const [spec, rawLines] = onComplete.mock.calls[0] ?? [];
    expect(spec).not.toBeNull();
    expect(rawLines).toHaveLength(1);
  });

  it("handles abort without setting error", async () => {
    const abortError = Object.assign(new Error("Aborted"), { name: "AbortError" });
    mockStreamNDJSON.mockImplementation(() => {
      async function* gen(): AsyncGenerator<never> {
        yield* [] as never[]; // satisfy require-yield
        throw abortError;
      }
      return gen();
    });

    const onError = vi.fn();
    const { result } = renderHook(() => useGenStream({ api: "/api/gen", onError }));

    await act(async () => {
      await result.current.send("Abort test");
    });

    expect(result.current.error).toBeNull();
    expect(result.current.isStreaming).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });

  it("calls onError when stream fails with non-abort error", async () => {
    mockStreamNDJSON.mockReturnValue(asyncGenError("Server error"));

    const onError = vi.fn();
    const { result } = renderHook(() => useGenStream({ api: "/api/gen", onError }));

    await act(async () => {
      await result.current.send("Fail test");
    });

    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe("Server error");
    expect(result.current.isStreaming).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
  });

  it("replaces a 429 with the per-user rate-limit copy, keeping the status", async () => {
    mockStreamNDJSON.mockImplementation(() => {
      async function* gen(): AsyncGenerator<never> {
        yield* [] as never[];
        throw Object.assign(new Error("Request failed: Too Many Requests"), {
          status: 429,
          retryAfterSeconds: 120,
        });
      }
      return gen();
    });

    const onError = vi.fn();
    const { result } = renderHook(() => useGenStream({ api: "/gen/stream", onError }));
    await act(async () => {
      await result.current.send("Test prompt");
    });

    expect(result.current.error?.message).toMatch(/too many requests.*2 minutes/i);
    expect((result.current.error as Error & { status?: number }).status).toBe(429);
    expect(onError).toHaveBeenCalledWith(result.current.error);
  });

  it("replaces an HTTP 504 with a timeout the user can act on, keeping the status", async () => {
    mockStreamNDJSON.mockImplementation(() => {
      async function* gen(): AsyncGenerator<never> {
        yield* [] as never[];
        throw Object.assign(new Error("Request failed: HTTP 504"), { status: 504 });
      }
      return gen();
    });

    const { result } = renderHook(() => useGenStream({ api: "/gen/stream" }));
    await act(async () => {
      await result.current.send("A form with 50 fields");
    });

    expect(result.current.error?.message).toMatch(/timed out/i);
    expect((result.current.error as Error & { status?: number }).status).toBe(504);
  });

  it("rewords a stream timeout, keeping the name it is classified by", async () => {
    mockStreamNDJSON.mockImplementation(() => {
      async function* gen(): AsyncGenerator<never> {
        yield* [] as never[];
        throw Object.assign(new Error("Check anything it was changing."), {
          name: "StreamTimeoutError",
        });
      }
      return gen();
    });

    const { result } = renderHook(() => useGenStream({ api: "/gen/stream" }));
    await act(async () => {
      await result.current.send("A form with 50 fields");
    });

    expect(result.current.error?.message).toMatch(/took too long/i);
    expect(result.current.error?.name).toBe("StreamTimeoutError");
  });

  it("ignores a second send while the first is still streaming", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockStreamNDJSON.mockImplementation(() =>
      (async function* () {
        await gate;
        yield { key: "root", type: "Text", props: { children: "Hi" } };
      })()
    );

    const { result } = renderHook(() => useGenStream({ api: "/gen/stream" }));

    await act(async () => {
      const first = result.current.send("one");
      const second = result.current.send("two");
      release();
      await first;
      await second;
    });

    expect(mockStreamNDJSON).toHaveBeenCalledTimes(1);
    expect(mockStreamNDJSON.mock.calls[0]?.[0].body.prompt).toBe("one");
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.spec).not.toBeNull();
  });

  it("ignores buffered chunks yielded after stop() and clear()", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockStreamNDJSON.mockImplementation(() =>
      (async function* () {
        await gate;
        yield { key: "root", type: "Text", props: { children: "Stale" } };
      })()
    );

    const onComplete = vi.fn();
    const { result } = renderHook(() => useGenStream({ api: "/gen/stream", onComplete }));

    let sendPromise!: Promise<void>;
    await act(async () => {
      sendPromise = result.current.send("stale prompt");
      await Promise.resolve();
    });

    await act(async () => {
      result.current.stop();
      result.current.clear();
      release();
      await sendPromise;
    });

    expect(result.current.spec).toBeNull();
    expect(result.current.rawLines).toEqual([]);
    expect(result.current.isStreaming).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("aborts an in-flight stream on unmount and ignores late chunks", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let capturedSignal: AbortSignal | undefined;
    mockStreamNDJSON.mockImplementation((opts: { signal?: AbortSignal }) => {
      capturedSignal = opts.signal;
      return (async function* () {
        await gate;
        yield { key: "root", type: "Text", props: { children: "Late" } };
      })();
    });

    const onComplete = vi.fn();
    const { result, unmount } = renderHook(() => useGenStream({ api: "/gen/stream", onComplete }));

    let sendPromise!: Promise<void>;
    await act(async () => {
      sendPromise = result.current.send("unmount prompt");
      await Promise.resolve();
    });

    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);

    await act(async () => {
      release();
      await sendPromise;
    });

    expect(onComplete).not.toHaveBeenCalled();
  });
});
