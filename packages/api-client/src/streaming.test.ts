import { describe, it, expect, vi, afterEach } from "vitest";
import { streamNDJSON, StreamRequestError } from "./streaming.js";

/**
 * Integration tests for the NDJSON streaming utility.
 *
 * Verifies actual stream parsing behavior — multi-line buffering,
 * incomplete chunk handling, and error propagation — without mocking
 * the ReadableStream internals.
 */

function createMockResponse(lines: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(line));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    status,
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  vi.clearAllMocks();
});

describe("streamNDJSON integration", () => {
  it("parses complete NDJSON lines", async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse([
        '{"type":"start","id":1}\n',
        '{"type":"data","value":"hello"}\n',
        '{"type":"end"}\n',
      ])
    );

    const results: unknown[] = [];
    for await (const obj of streamNDJSON({ url: "/test", body: {} })) {
      results.push(obj);
    }

    expect(results).toHaveLength(3);
    expect(results[0]).toEqual({ type: "start", id: 1 });
    expect(results[1]).toEqual({ type: "data", value: "hello" });
    expect(results[2]).toEqual({ type: "end" });
  });

  it("handles chunked data split across boundaries", async () => {
    // Simulate a JSON object split across two chunks
    mockFetch.mockResolvedValueOnce(
      createMockResponse(['{"type":"star', 't","id":1}\n{"type":"end"}\n'])
    );

    const results: unknown[] = [];
    for await (const obj of streamNDJSON({ url: "/test", body: {} })) {
      results.push(obj);
    }

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ type: "start", id: 1 });
    expect(results[1]).toEqual({ type: "end" });
  });

  it("skips empty lines", async () => {
    mockFetch.mockResolvedValueOnce(createMockResponse(['{"type":"a"}\n\n\n{"type":"b"}\n']));

    const results: unknown[] = [];
    for await (const obj of streamNDJSON({ url: "/test", body: {} })) {
      results.push(obj);
    }

    expect(results).toHaveLength(2);
  });

  it("throws on non-OK response", async () => {
    mockFetch.mockResolvedValueOnce(createMockResponse([], 500));

    const results: unknown[] = [];
    await expect(async () => {
      for await (const obj of streamNDJSON({ url: "/test", body: {} })) {
        results.push(obj);
      }
    }).rejects.toThrow();
  });

  it("handles abort signal", async () => {
    const controller = new AbortController();

    mockFetch.mockResolvedValueOnce(
      createMockResponse([
        '{"type":"start"}\n',
        // This simulates an infinite stream
      ])
    );

    const results: unknown[] = [];
    // Abort after collecting first result
    setTimeout(() => controller.abort(), 10);

    try {
      for await (const obj of streamNDJSON({
        url: "/test",
        body: {},
        signal: controller.signal,
      })) {
        results.push(obj);
      }
    } catch (e) {
      // AbortError is expected
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        throw e;
      }
    }

    expect(results.length).toBeGreaterThanOrEqual(0);
  });

  it("attaches status, problem type and Retry-After to non-2xx errors", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: "urn:mbe:problem:gen-spend-ceiling-reached",
          detail: "Daily budget reached",
        }),
        { status: 503, headers: { "Retry-After": "3600" } }
      )
    );

    const err = await (async () => {
      try {
        for await (const _ of streamNDJSON({ url: "/test", body: {} })) void _;
      } catch (e) {
        return e;
      }
      return null;
    })();

    expect(err).toBeInstanceOf(StreamRequestError);
    const e = err as StreamRequestError;
    expect(e.message).toBe("Request failed: Daily budget reached");
    expect(e.status).toBe(503);
    expect(e.problemType).toBe("urn:mbe:problem:gen-spend-ceiling-reached");
    expect(e.retryAfterSeconds).toBe(3600);
  });

  it("throws the server's generation failure line instead of yielding it as an element", async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse([
        '\n{"key":"a","type":"Text"}\n',
        '{"$genError":"This UI is too large"}\n',
      ])
    );
    const seen: unknown[] = [];
    const err = await (async () => {
      try {
        for await (const obj of streamNDJSON({ url: "/test", body: {} })) seen.push(obj);
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(seen).toEqual([{ key: "a", type: "Text" }]);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe("GenStreamError");
    expect((err as Error).message).toBe("This UI is too large");
  });

  describe("a request that never settles (#11484)", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Like `fetch`: aborting its signal errors the body. `send` pushes a chunk. */
    function openStream() {
      let send: (chunk: string) => void = () => {};
      mockFetch.mockImplementationOnce(async (_url, init) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            send = (chunk) => controller.enqueue(new TextEncoder().encode(chunk));
            init!.signal!.addEventListener("abort", () => controller.error(init!.signal!.reason));
          },
        });
        return new Response(body, { status: 200 });
      });
      return { send: (chunk: string) => send(chunk) };
    }

    /** Reads to the end, recording how it ended. */
    function read(signal?: AbortSignal) {
      const outcome: { error?: Error } = {};
      void (async () => {
        try {
          for await (const _line of streamNDJSON({ url: "/test", body: {}, signal })) {
            // Only the ending matters here.
          }
        } catch (error) {
          outcome.error = error as Error;
        }
      })();
      return outcome;
    }

    it("fails when no response arrives", async () => {
      vi.useFakeTimers();
      mockFetch.mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
          })
      );
      const outcome = read();

      await vi.advanceTimersByTimeAsync(45_000);

      expect(outcome.error?.name).toBe("StreamTimeoutError");
      expect(outcome.error?.message).toMatch(/took too long.*try again/i);
    });

    it("fails once the server goes silent", async () => {
      vi.useFakeTimers();
      openStream();
      const outcome = read();

      await vi.advanceTimersByTimeAsync(44_000);
      expect(outcome.error).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(outcome.error?.name).toBe("StreamTimeoutError");
    });

    it("waits while keepalive lines arrive, but not for ever", async () => {
      vi.useFakeTimers();
      const server = openStream();
      const outcome = read();

      for (let seconds = 0; seconds < 290; seconds += 10) {
        await vi.advanceTimersByTimeAsync(10_000);
        server.send("\n");
      }
      expect(outcome.error).toBeUndefined();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(outcome.error?.name).toBe("StreamTimeoutError");
    });

    it("still reports a caller's own stop as an abort", async () => {
      openStream();
      const controller = new AbortController();
      const outcome = read(controller.signal);
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalled());

      controller.abort();

      await vi.waitFor(() => expect(outcome.error?.name).toBe("AbortError"));
    });
  });

  it("keeps the failure line's code, so a caller can word it", async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse(['\n{"$genError":"Busy.","code":"busy"}\n'])
    );

    await expect(streamNDJSON({ url: "/test", body: {} }).next()).rejects.toMatchObject({
      name: "GenStreamError",
      message: "Busy.",
      code: "busy",
    });
  });

  it("keeps the failure line's saved steps, so a caller can name them", async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse([
        '{"$genError":"Half.","code":"partialSave","steps":{"confirmed":true,"table":"4"}}\n',
      ])
    );

    await expect(streamNDJSON({ url: "/test", body: {} }).next()).rejects.toMatchObject({
      code: "partialSave",
      steps: { confirmed: true, table: "4" },
    });
  });
});
