/**
 * #11235: the server ends every stream after a maximum age. These tests run the
 * real `@microsoft/fetch-event-source` against a stubbed `fetch`, so they pin
 * what the library does around a clean close rather than what a fake assumes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SseClient } from "./sse-client.js";

const fetchMock = vi.fn();
const streams: ReadableStreamDefaultController<Uint8Array>[] = [];

function openStreamResponse(): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      streams.push(controller);
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function makeClient() {
  const callbacks = {
    onEvent: vi.fn(),
    onError: vi.fn(),
    onConnected: vi.fn(),
    onDisconnected: vi.fn(),
  };
  const client = new SseClient({ url: "http://localhost/stream", eventTypes: [], ...callbacks });
  return { client, ...callbacks };
}

beforeEach(() => {
  vi.useFakeTimers();
  streams.length = 0;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => openStreamResponse());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("SseClient — the server ends the stream cleanly", () => {
  it("marks the connection disconnected without reporting an error", async () => {
    const { client, onConnected, onDisconnected, onError } = makeClient();
    client.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(onConnected).toHaveBeenCalledTimes(1);

    streams[0]!.close();
    await vi.advanceTimersByTimeAsync(0);

    expect(onDisconnected).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    client.disconnect();
  });

  it("opens exactly one new connection after the backoff delay", async () => {
    const { client, onConnected } = makeClient();
    client.connect();
    await vi.advanceTimersByTimeAsync(0);

    streams[0]!.close();
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onConnected).toHaveBeenCalledTimes(2);

    // Neither the library nor a second timer adds another attempt.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    client.disconnect();
  });

  it("does not reconnect after a deliberate disconnect()", async () => {
    const { client, onDisconnected } = makeClient();
    client.connect();
    await vi.advanceTimersByTimeAsync(0);

    client.disconnect();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onDisconnected).not.toHaveBeenCalled();
  });

  it("cancels the scheduled reconnect when disconnect() follows a clean close", async () => {
    const { client } = makeClient();
    client.connect();
    await vi.advanceTimersByTimeAsync(0);

    streams[0]!.close();
    await vi.advanceTimersByTimeAsync(0);
    client.disconnect();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignores a close that arrives after disconnect()", async () => {
    const { client, onDisconnected } = makeClient();
    client.connect();
    await vi.advanceTimersByTimeAsync(0);

    // The stream ends and the caller leaves before the close is processed.
    streams[0]!.close();
    client.disconnect();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onDisconnected).not.toHaveBeenCalled();
  });
});
