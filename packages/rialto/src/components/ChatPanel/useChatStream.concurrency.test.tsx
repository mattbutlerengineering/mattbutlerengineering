import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useChatStream, type ChatStreamFn } from "./useChatStream.js";

const stream = vi.fn<ChatStreamFn>();

const props = () => ({
  api: "/api/gen/agent",
  stream,
  getAccessToken: () => "test-token",
  domainContext: { schemas: [] },
});

async function* lines(...items: unknown[]): AsyncGenerator<unknown> {
  yield* items;
}

/** A reply that waits for `end()` before it yields anything. */
function held(...items: unknown[]) {
  let end!: () => void;
  const gate = new Promise<void>((resolve) => (end = resolve));
  async function* reply(): AsyncGenerator<unknown> {
    await gate;
    yield* items;
  }
  return { stream: reply(), end };
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

const proposal = (actionId: string, guestName: string) => ({
  type: "action_request",
  actionId,
  toolName: "create_reservation",
  toolInput: { guestName },
  fields: [{ field: "guestName", kind: "text", label: "Guest", value: guestName }],
});
const SAVED = { type: "tool_status", tool: "create_reservation", status: "complete" };

describe("useChatStream concurrency", () => {
  beforeEach(() => {
    stream.mockReset();
  });

  it("does not abort a confirm in flight when a second card is confirmed (#11432)", async () => {
    const first = held(SAVED);
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada"), proposal("a2", "Bob")))
      .mockReturnValueOnce(first.stream)
      .mockReturnValueOnce(lines(SAVED));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("book both");
    });

    let confirming!: Promise<void>;
    await act(async () => {
      confirming = result.current.confirmAction("a1");
      await tick();
      await result.current.confirmAction("a2");
    });

    expect(stream).toHaveBeenCalledTimes(2);
    expect(stream.mock.calls[1]![0].signal?.aborted).toBe(false);
    expect(result.current.proposals.map((p) => p.action.actionId)).toEqual(["a1", "a2"]);

    await act(async () => {
      first.end();
      await confirming;
    });
    // Once the first reports, the second can be confirmed.
    await act(async () => {
      await result.current.confirmAction("a2");
    });
    expect(result.current.saved.map((s) => s.action.actionId)).toEqual(["a1", "a2"]);
  });
});
