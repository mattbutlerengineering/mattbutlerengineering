import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";
import { frCA } from "../../i18n/locales/fr-CA";
import type { RialtoMessages } from "../../i18n/messages";
import { useChatStream, type ChatStreamFn } from "./useChatStream.js";

// In-memory stream adapter: the second implementation of ChatStreamFn that
// justifies the injection seam (the app supplies the real NDJSON transport).
const streamNDJSON = vi.fn<ChatStreamFn>();

function createMockProps() {
  return {
    api: "/api/gen/agent",
    stream: streamNDJSON,
    getAccessToken: vi.fn(() => "test-token"),
    domainContext: {
      schemas: [{ name: "Reservation", description: "A booking", fields: "id, guestName" }],
    },
  };
}

async function* mockStream<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

/** An async generator whose first `next()` rejects — simulates a fetch failure. */
function erroringStream<T>(error: Error): AsyncGenerator<T> {
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next(): Promise<IteratorResult<T>> {
      return Promise.reject(error);
    },
    return(): Promise<IteratorResult<T>> {
      return Promise.resolve({ done: true, value: undefined as unknown as T });
    },
    throw(): Promise<IteratorResult<T>> {
      return Promise.reject(error);
    },
    [Symbol.asyncDispose](): Promise<void> {
      return Promise.resolve();
    },
  };
}

function conversationIdOfCall(index: number): string {
  const body = vi.mocked(streamNDJSON).mock.calls[index]![0].body as { conversationId: string };
  return body.conversationId;
}

describe("useChatStream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts with empty messages and not streaming", () => {
    const { result } = renderHook(() => useChatStream(createMockProps()));

    expect(result.current.messages).toEqual([]);
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("sends one conversationId on every turn of a chat", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(mockStream([{ type: "text", content: "one" }]))
      .mockReturnValueOnce(mockStream([{ type: "text", content: "two" }]));
    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("first");
    });
    await act(async () => {
      await result.current.send("second");
    });

    const first = conversationIdOfCall(0);
    const second = conversationIdOfCall(1);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
  });

  it("keeps sources from a sources event and from a text line, never sending them back (#12018)", async () => {
    const one = { id: "r1", label: "Reservation for Avery Chen", href: "/reservations/r1" };
    const two = { id: "g1", label: "Guest note" };
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          { type: "text", content: "Avery booked.[^1]", sources: [one] },
          { type: "sources", sources: [one, two, { nope: true }] },
          { type: "text", content: " Nuts.[^2]" },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "two" }]));
    const { result } = renderHook(() => useChatStream(createMockProps()));
    await act(async () => {
      await result.current.send("first");
    });
    expect(result.current.messages[1]).toMatchObject({ sources: [one, two] });
    await act(async () => {
      await result.current.send("second");
    });
    expect(result.current.messages[3]).not.toHaveProperty("sources");
    const sent = vi.mocked(streamNDJSON).mock.calls[1]![0].body as { messages: object[] };
    expect(sent.messages[1]).toEqual({ role: "assistant", content: "Avery booked.[^1] Nuts.[^2]" });
  });

  it("keeps the turn's trace id on the reply and never sends it back (#11649)", async () => {
    const traceId = "0af7651916cd43dd8448eb211c80319c";
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          { type: "trace", traceId },
          { type: "text", content: "one" },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "two" }]));
    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("first");
    });
    await act(async () => {
      await result.current.send("second");
    });

    expect(result.current.messages[1]).toMatchObject({ content: "one", traceId });
    expect(result.current.messages[3]).not.toHaveProperty("traceId");
    const sent = vi.mocked(streamNDJSON).mock.calls[1]![0].body as { messages: object[] };
    expect(sent.messages[1]).toEqual({ role: "assistant", content: "one" });
  });

  it("starts a new conversationId for a new chat", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(mockStream([{ type: "text", content: "a" }]))
      .mockReturnValueOnce(mockStream([{ type: "text", content: "b" }]));

    const ids: unknown[] = [];
    for (const text of ["hello", "hello again"]) {
      const { result, unmount } = renderHook(() => useChatStream(createMockProps()));
      await act(async () => {
        await result.current.send(text);
      });
      ids.push(conversationIdOfCall(vi.mocked(streamNDJSON).mock.calls.length - 1));
      unmount();
    }

    expect(ids[0]).not.toBe(ids[1]);
  });

  it("merges requestContext into every request body", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(mockStream([{ type: "text", content: "ok" }]));
    const { result } = renderHook(() =>
      useChatStream({
        ...createMockProps(),
        requestContext: { venueId: "venue-1", timeZone: "America/Los_Angeles" },
      })
    );

    await act(async () => {
      await result.current.send("how does tonight look?");
    });

    expect(vi.mocked(streamNDJSON).mock.calls[0]![0].body).toEqual({
      venueId: "venue-1",
      timeZone: "America/Los_Angeles",
      conversationId: expect.any(String),
      messages: [{ role: "user", content: "how does tonight look?" }],
    });
  });

  it("sends a message and accumulates response from NDJSON stream", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      mockStream([
        { type: "text", content: "Hello" },
        { type: "text", content: " there" },
      ])
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("what is available?");
    });

    expect(result.current.messages).toEqual([
      { role: "user", content: "what is available?" },
      { role: "assistant", content: "Hello there" },
    ]);
    expect(result.current.isStreaming).toBe(false);
  });

  it("passes auth token in headers", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(mockStream([]));

    const props = createMockProps();
    const { result } = renderHook(() => useChatStream(props));

    await act(async () => {
      await result.current.send("hello");
    });

    expect(streamNDJSON).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/api/gen/agent",
        headers: expect.objectContaining({
          Authorization: "Bearer test-token",
        }),
      })
    );
  });

  it("sends full message history on each request", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(mockStream([{ type: "text", content: "first reply" }]))
      .mockReturnValueOnce(mockStream([{ type: "text", content: "second reply" }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("message one");
    });

    await act(async () => {
      await result.current.send("message two");
    });

    const secondCall = vi.mocked(streamNDJSON).mock.calls[1]![0];
    const body = secondCall.body as { messages: Array<{ role: string; content: string }> };
    expect(body.messages).toEqual([
      { role: "user", content: "message one" },
      { role: "assistant", content: "first reply" },
      { role: "user", content: "message two" },
    ]);
  });

  it("accumulates element lines into message parts", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      mockStream([
        { type: "text", content: "Here are the slots:" },
        {
          type: "element",
          element: { id: "card-1", type: "Card", props: { title: "7pm" }, children: [] },
        },
        { type: "text", content: " Pick one." },
      ])
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("show slots");
    });

    const assistantMsg = result.current.messages[1]!;
    expect(assistantMsg.role).toBe("assistant");
    expect(assistantMsg.content).toBe("Here are the slots: Pick one.");
    expect(assistantMsg.elements).toEqual([
      { id: "card-1", type: "Card", props: { title: "7pm" }, children: [] },
    ]);
  });

  it("exposes pending action from action_request lines", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      mockStream([
        {
          type: "action_request",
          actionId: "call-3",
          toolName: "create_reservation",
          toolInput: { guestName: "Smith", date: "2026-05-18", time: "19:00", partySize: 4 },
        },
        { type: "text", content: "Ready to book for Smith?" },
      ])
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book Smith at 7pm");
    });

    expect(result.current.pendingAction).toEqual({
      actionId: "call-3",
      toolName: "create_reservation",
      toolInput: { guestName: "Smith", date: "2026-05-18", time: "19:00", partySize: 4 },
    });
  });

  it("passes field descriptors from an action_request through to the pending action", async () => {
    const fields = [{ field: "partySize", kind: "partySize", label: "Party", value: 4 }];
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      mockStream([
        {
          type: "action_request",
          actionId: "call-4",
          toolName: "create_reservation",
          toolInput: { partySize: 4 },
          fields,
        },
      ])
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book four");
    });

    expect(result.current.pendingAction).toEqual({
      actionId: "call-4",
      toolName: "create_reservation",
      toolInput: { partySize: 4 },
      fields,
    });
  });

  it("confirm targets the venue the action was proposed in, even after a venue switch", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          {
            type: "action_request",
            actionId: "call-9",
            toolName: "update_table_status",
            toolInput: { tableNumber: 5, status: "DIRTY" },
          },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Done" }]));

    const { result, rerender } = renderHook(
      ({ venueId }: { venueId: string }) =>
        useChatStream({ ...createMockProps(), requestContext: { venueId } }),
      { initialProps: { venueId: "venue-a" } }
    );

    await act(async () => {
      await result.current.send("table 5 is dirty");
    });
    rerender({ venueId: "venue-b" });
    await act(async () => {
      await result.current.confirmAction();
    });

    const confirmBody = vi.mocked(streamNDJSON).mock.calls[1]![0].body as { venueId: string };
    expect(confirmBody.venueId).toBe("venue-a");
  });

  it("New chat leaves a confirmed write in flight alone, and works once it reports", async () => {
    let finish!: () => void;
    const held = new Promise<void>((r) => (finish = r));
    async function* heldStream(): AsyncGenerator<unknown> {
      await held;
      yield { type: "text", content: "Saved" };
    }
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          {
            type: "action_request",
            actionId: "call-9",
            toolName: "create_reservation",
            toolInput: { guestName: "Ana" },
          },
        ])
      )
      .mockReturnValueOnce(heldStream() as ReturnType<ChatStreamFn>);
    const { result } = renderHook(() => useChatStream(createMockProps()));
    await act(async () => {
      await result.current.send("book Ana");
    });

    let confirming!: Promise<void>;
    await act(async () => {
      confirming = result.current.confirmAction();
      await Promise.resolve();
    });
    expect(result.current.isConfirming).toBe(true);

    act(() => {
      result.current.reset();
    });
    const signal = vi.mocked(streamNDJSON).mock.calls[1]![0].signal;
    expect(signal?.aborted).toBe(false);
    expect(result.current.messages.length).toBeGreaterThan(0);

    await act(async () => {
      finish();
      await confirming;
    });
    expect(result.current.isConfirming).toBe(false);
    act(() => {
      result.current.reset();
    });
    expect(result.current.messages).toEqual([]);
  });

  it("confirm sends action_confirm message and clears pending", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          {
            type: "action_request",
            actionId: "call-3",
            toolName: "create_reservation",
            toolInput: { guestName: "Smith" },
          },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Reservation confirmed!" }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book Smith");
    });

    expect(result.current.pendingAction).toBeTruthy();

    await act(async () => {
      await result.current.confirmAction();
    });

    expect(result.current.pendingAction).toBeNull();

    const lastCall = vi.mocked(streamNDJSON).mock.calls[1]![0];
    const body = lastCall.body as {
      actionConfirm: { actionId: string; toolName: string; toolInput: Record<string, unknown> };
    };
    // The server's confirmation gate executes exactly this toolName + toolInput,
    // so the confirm resend must carry what the user saw — not just the id.
    expect(body.actionConfirm).toEqual({
      actionId: "call-3",
      toolName: "create_reservation",
      toolInput: { guestName: "Smith" },
    });
  });

  it("retry after a confirm does not replay actionConfirm", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          {
            type: "action_request",
            actionId: "call-3",
            toolName: "create_reservation",
            toolInput: { guestName: "Smith" },
          },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Done" }]))
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Retried" }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book Smith");
    });
    await act(async () => {
      await result.current.confirmAction();
    });
    await act(async () => {
      await result.current.retry();
    });

    // The server's gate re-arms on any body carrying actionConfirm, so a
    // replayed confirm would execute the write a second time. A retry must
    // re-ask the model instead — the gate then holds the write for a fresh,
    // explicit confirmation.
    const retryBody = vi.mocked(streamNDJSON).mock.calls[2]![0].body as Record<string, unknown>;
    expect(retryBody.actionConfirm).toBeUndefined();
    expect(retryBody.messages).toEqual([{ role: "user", content: "book Smith" }]);
  });

  it("keeps a placeholder reply when a card confirm only proposes a tool without fields", async () => {
    const fields = [{ field: "partySize", kind: "partySize", label: "Party", value: 4 }];
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          {
            type: "action_request",
            actionId: "card-1",
            toolName: "create_reservation",
            toolInput: { partySize: 4 },
            fields,
          },
        ])
      )
      .mockReturnValueOnce(
        mockStream([
          {
            type: "action_request",
            actionId: "bar-1",
            toolName: "seat_walk_in",
            toolInput: { partySize: 2 },
          },
        ])
      );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book four");
    });
    await act(async () => {
      await result.current.confirmAction("card-1");
    });
    act(() => {
      result.current.cancelAction("bar-1");
    });

    expect(result.current.messages.at(-1)).toMatchObject({
      role: "assistant",
      note: "Cancelled. Nothing was changed.",
    });
  });

  // #11179: the note rides back to the model, which took a table id in it for a booking id.
  it("names a select field by its option label, never its raw id, in the cancel note", async () => {
    const fields = [
      {
        field: "tableId",
        kind: "select",
        label: "Table",
        value: "cmwfhla62000t01bl7qay772k",
        options: [{ value: "cmwfhla62000t01bl7qay772k", label: "L4" }],
      },
      { field: "partySize", kind: "partySize", label: "Party", value: 4 },
    ];
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      mockStream([
        {
          type: "action_request",
          actionId: "card-1",
          toolName: "create_reservation",
          toolInput: { tableId: "cmwfhla62000t01bl7qay772k", partySize: 4 },
          fields,
        },
      ])
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));
    await act(async () => {
      await result.current.send("book four");
    });
    act(() => {
      result.current.cancelAction("card-1");
    });

    const note = result.current.messages.at(-1)?.note ?? "";
    expect(note).toContain("Table: L4");
    expect(note).not.toContain("cmwfhla62000t01bl7qay772k");
  });

  it("retry after a failed confirm keeps replies about writes that already saved", async () => {
    const field = (name: string) => [{ field: name, kind: "text", label: name, value: "x" }];
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          {
            type: "action_request",
            actionId: "a",
            toolName: "set_hours",
            toolInput: {},
            fields: field("hours"),
          },
          {
            type: "action_request",
            actionId: "b",
            toolName: "set_closure",
            toolInput: {},
            fields: field("closure"),
          },
        ])
      )
      .mockReturnValueOnce(
        mockStream([
          { type: "tool_status", tool: "set_hours", status: "complete" },
          { type: "text", content: "Hours saved." },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Could not save." }]))
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Retried" }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("update hours and closure");
    });
    await act(async () => {
      await result.current.confirmAction("a");
    });
    await act(async () => {
      await result.current.confirmAction("b");
    });
    await act(async () => {
      await result.current.retry();
    });

    const retryBody = vi.mocked(streamNDJSON).mock.calls[3]![0].body as {
      actionConfirm?: unknown;
      messages: Array<{ role: string; content: string }>;
    };
    expect(retryBody.actionConfirm).toBeUndefined();
    expect(retryBody.messages).toEqual([
      { role: "user", content: "update hours and closure" },
      { role: "assistant", content: "Hours saved." },
    ]);
  });

  it("cancel clears pending action and adds cancel message", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      mockStream([
        {
          type: "action_request",
          actionId: "call-3",
          toolName: "create_reservation",
          toolInput: { guestName: "Smith" },
        },
      ])
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book Smith");
    });

    act(() => {
      result.current.cancelAction();
    });

    expect(result.current.pendingAction).toBeNull();
  });

  it("tells the model about a cancel on the next turn, so it doesn't re-ask", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          { type: "text", content: "Seat Lee at lml?" },
          {
            type: "action_request",
            actionId: "call-4",
            toolName: "seat_walk_in",
            toolInput: { partySize: 2 },
          },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Okay." }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("seat Lee");
    });
    act(() => {
      result.current.cancelAction();
    });

    expect(result.current.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: "Seat Lee at lml?",
      note: "Cancelled. Nothing was changed.",
    });

    await act(async () => {
      await result.current.send("thanks");
    });

    const body = vi.mocked(streamNDJSON).mock.calls[1]![0].body as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.messages).toEqual([
      { role: "user", content: "seat Lee" },
      { role: "assistant", content: "Seat Lee at lml?\n\nCancelled. Nothing was changed." },
      { role: "user", content: "thanks" },
    ]);
  });

  it("treats sending a new message while a confirm is pending as cancelling it", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          { type: "text", content: "Seat Lee at lml?" },
          {
            type: "action_request",
            actionId: "call-5",
            toolName: "seat_walk_in",
            toolInput: { partySize: 2 },
          },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Tables 4 and 5." }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("seat Lee");
    });
    await act(async () => {
      await result.current.send("which tables are free?");
    });

    expect(result.current.pendingAction).toBeNull();
    expect(result.current.messages[1]).toMatchObject({
      content: "Seat Lee at lml?",
      note: "Cancelled. Nothing was changed.",
    });
    expect(result.current.messages[3]).not.toHaveProperty("note");
    const body = vi.mocked(streamNDJSON).mock.calls[1]![0].body as {
      messages: Array<{ content: string }>;
    };
    expect(body.messages[1]!.content).toBe("Seat Lee at lml?\n\nCancelled. Nothing was changed.");
  });

  it("exposes a human-readable error when the stream fails", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      erroringStream(new Error("Request failed: Internal Server Error"))
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book a table");
    });

    expect(result.current.error?.message).toBe("Request failed: Internal Server Error");
    expect(result.current.isStreaming).toBe(false);
  });

  it("retry resends the last request and clears the error on success", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(erroringStream(new Error("Request failed: Internal Server Error")))
      .mockReturnValueOnce(mockStream([{ type: "text", content: "Got it" }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("book a table");
    });

    expect(result.current.error).not.toBeNull();

    await act(async () => {
      await result.current.retry();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.messages.at(-1)).toEqual({
      role: "assistant",
      content: "Got it",
    });

    const [firstCall, secondCall] = vi.mocked(streamNDJSON).mock.calls;
    expect(secondCall![0].body).toEqual(firstCall![0].body);
  });

  it("sets isStreaming true during streaming", async () => {
    let resolveStream: () => void;
    const streamPromise = new Promise<void>((r) => {
      resolveStream = r;
    });

    async function* slowStream() {
      yield { type: "text", content: "chunk" };
      await streamPromise;
    }

    vi.mocked(streamNDJSON).mockReturnValueOnce(slowStream());

    const { result } = renderHook(() => useChatStream(createMockProps()));

    let sendPromise: Promise<void>;
    act(() => {
      sendPromise = result.current.send("hello");
    });

    expect(result.current.isStreaming).toBe(true);

    await act(async () => {
      resolveStream!();
      await sendPromise!;
    });

    expect(result.current.isStreaming).toBe(false);
  });

  it("surfaces permission_denied events and resets them on the next request", async () => {
    vi.mocked(streamNDJSON)
      .mockReturnValueOnce(
        mockStream([
          { type: "permission_denied", toolName: "Bash", reason: "Command is blocked" },
          { type: "text", content: "I could not do that." },
        ])
      )
      .mockReturnValueOnce(mockStream([{ type: "text", content: "ok" }]));

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("run it");
    });
    expect(result.current.permissionDenials).toEqual([
      { toolName: "Bash", reason: "Command is blocked" },
    ]);

    await act(async () => {
      await result.current.send("again");
    });
    expect(result.current.permissionDenials).toEqual([]);
  });

  it.each([
    ["en-US", undefined, "Not allowed"],
    ["es-MX", esMX, "No permitido"],
    ["fr-CA", frCA, "Non autorisé"],
  ] as const)(
    "falls back to the %s no-reason denial text",
    async (_tag, messages: RialtoMessages | undefined, reason) => {
      vi.mocked(streamNDJSON).mockReturnValueOnce(
        mockStream([{ type: "permission_denied", toolName: "Bash" }])
      );
      const wrapper = ({ children }: { children: ReactNode }) => (
        <RialtoLocaleProvider messages={messages}>{children}</RialtoLocaleProvider>
      );
      const { result } = renderHook(() => useChatStream(createMockProps()), { wrapper });

      await act(async () => {
        await result.current.send("run it");
      });
      expect(result.current.permissionDenials).toEqual([{ toolName: "Bash", reason }]);
    }
  );

  it("tracks the running tool from tool_status events and clears it when the tool completes", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    async function* stream() {
      yield { type: "tool_status", tool: "lookup_reservation", status: "running" };
      await gate;
      yield { type: "tool_status", tool: "lookup_reservation", status: "complete" };
    }
    vi.mocked(streamNDJSON).mockReturnValueOnce(stream());

    const { result } = renderHook(() => useChatStream(createMockProps()));

    let sendPromise: Promise<void>;
    await act(async () => {
      sendPromise = result.current.send("find it");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.activeTool).toBe("lookup_reservation");

    await act(async () => {
      release();
      await sendPromise!;
    });
    expect(result.current.activeTool).toBeNull();
  });

  it("clears the running tool when the stream ends without a complete event", async () => {
    vi.mocked(streamNDJSON).mockReturnValueOnce(
      mockStream([{ type: "tool_status", tool: "lookup_reservation", status: "running" }])
    );

    const { result } = renderHook(() => useChatStream(createMockProps()));

    await act(async () => {
      await result.current.send("find it");
    });
    expect(result.current.activeTool).toBeNull();
  });
  describe("a message sent while a reply streams", () => {
    /** A stream that yields `first`, waits for `release()`, then yields `rest`. */
    function gatedStream<T>(first: T, rest: T[] = []) {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      async function* lines(): AsyncGenerator<T> {
        yield first;
        await gate;
        yield* rest;
      }
      return { lines: lines(), release };
    }

    function wireMessagesOfCall(index: number): { role: string; content: string }[] {
      const body = vi.mocked(streamNDJSON).mock.calls[index]![0].body as {
        messages: { role: string; content: string }[];
      };
      return body.messages;
    }

    it("is queued, then sent with the whole reply once it finishes", async () => {
      const gated = gatedStream({ type: "text", content: "Six " }, [
        { type: "text", content: "tables." },
      ]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(gated.lines)
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Two are free." }]));
      const { result } = renderHook(() => useChatStream(createMockProps()));

      let first!: Promise<void>;
      await act(async () => {
        first = result.current.send("how many tables?");
        await Promise.resolve();
      });
      await act(async () => {
        await result.current.send("and how many are free?");
      });

      expect(result.current.queued).toBe("and how many are free?");
      expect(streamNDJSON).toHaveBeenCalledTimes(1);
      expect(result.current.isStreaming).toBe(true);

      await act(async () => {
        gated.release();
        await first;
      });

      expect(result.current.queued).toBeNull();
      expect(streamNDJSON).toHaveBeenCalledTimes(2);
      expect(wireMessagesOfCall(1)).toEqual([
        { role: "user", content: "how many tables?" },
        { role: "assistant", content: "Six tables." },
        { role: "user", content: "and how many are free?" },
      ]);
      expect(result.current.messages.at(-1)).toMatchObject({ content: "Two are free." });
    });

    it("is handed back, not sent, when the reply ends on a proposed write", async () => {
      const gated = gatedStream({ type: "text", content: "Seat them?" }, [
        { type: "action_request", actionId: "a1", toolName: "seat_walk_in", toolInput: {} },
      ]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(gated.lines);
      const onQueueReturned = vi.fn();
      const { result } = renderHook(() => useChatStream({ ...createMockProps(), onQueueReturned }));

      let first!: Promise<void>;
      await act(async () => {
        first = result.current.send("walk-in for 2");
        await Promise.resolve();
      });
      await act(async () => {
        await result.current.send("what about table 4?");
      });
      await act(async () => {
        gated.release();
        await first;
      });

      expect(streamNDJSON).toHaveBeenCalledTimes(1);
      expect(result.current.pendingAction?.actionId).toBe("a1");
      expect(result.current.queued).toBeNull();
      expect(onQueueReturned).toHaveBeenCalledWith("what about table 4?");
    });

    it("is handed back when the user stops the reply", async () => {
      const gated = gatedStream({ type: "text", content: "Let me" });
      vi.mocked(streamNDJSON).mockReturnValueOnce(gated.lines);
      const onQueueReturned = vi.fn();
      const { result } = renderHook(() => useChatStream({ ...createMockProps(), onQueueReturned }));

      await act(async () => {
        void result.current.send("tonight?");
        await Promise.resolve();
      });
      await act(async () => {
        await result.current.send("never mind");
      });
      act(() => {
        result.current.stop();
      });

      expect(result.current.queued).toBeNull();
      expect(onQueueReturned).toHaveBeenCalledWith("never mind");
      expect(streamNDJSON).toHaveBeenCalledTimes(1);
    });

    it("joins a second queued message onto the first", async () => {
      const gated = gatedStream({ type: "text", content: "One moment." });
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(gated.lines)
        .mockReturnValueOnce(mockStream([{ type: "text", content: "ok" }]));
      const { result } = renderHook(() => useChatStream(createMockProps()));

      let first!: Promise<void>;
      await act(async () => {
        first = result.current.send("tonight?");
        await Promise.resolve();
      });
      await act(async () => {
        await result.current.send("party of 4");
        await result.current.send("at 7pm");
      });
      expect(result.current.queued).toBe("party of 4\nat 7pm");

      await act(async () => {
        gated.release();
        await first;
      });
      expect(wireMessagesOfCall(1).at(-1)).toEqual({ role: "user", content: "party of 4\nat 7pm" });
    });
  });
  describe("with a storageKey", () => {
    const KEY = "chat:test";

    beforeEach(() => {
      sessionStorage.clear();
    });

    it("restores the conversation and its id after a remount", async () => {
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Two bookings." }]))
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Yes." }]));
      const first = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await first.result.current.send("tonight?");
      });
      first.unmount();

      const second = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(second.result.current.messages).toEqual([
        { role: "user", content: "tonight?" },
        { role: "assistant", content: "Two bookings." },
      ]);

      await act(async () => {
        await second.result.current.send("any VIPs?");
      });
      expect(conversationIdOfCall(1)).toBe(conversationIdOfCall(0));
    });

    it("keeps the reply's trace id across a remount (#11649)", async () => {
      const traceId = "0af7651916cd43dd8448eb211c80319c";
      vi.mocked(streamNDJSON).mockReturnValueOnce(
        mockStream([
          { type: "trace", traceId },
          { type: "text", content: "Two bookings." },
        ])
      );
      const first = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await first.result.current.send("tonight?");
      });
      first.unmount();

      const second = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(second.result.current.messages[1]).toMatchObject({ traceId });
    });

    it("does not keep a turn that never got a reply", async () => {
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Two bookings." }]))
        .mockReturnValueOnce(erroringStream(new Error("offline")));
      const first = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await first.result.current.send("tonight?");
      });
      await act(async () => {
        await first.result.current.send("any VIPs?");
      });
      first.unmount();

      const second = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(second.result.current.messages.map((m) => m.content)).toEqual([
        "tonight?",
        "Two bookings.",
      ]);
    });

    it("shows a turn finished in one mounted chat in another with the same key", async () => {
      vi.mocked(streamNDJSON).mockReturnValueOnce(
        mockStream([{ type: "text", content: "Two bookings." }])
      );
      const drawer = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      const page = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));

      await act(async () => {
        await page.result.current.send("tonight?");
      });

      expect(drawer.result.current.messages.map((m) => m.content)).toEqual([
        "tonight?",
        "Two bookings.",
      ]);
    });

    it("notes a pending write as cancelled when another chat with the same key sends past it", async () => {
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(
          mockStream([
            { type: "text", content: "Seat Lee at lml?" },
            {
              type: "action_request",
              actionId: "call-x",
              toolName: "seat_walk_in",
              toolInput: { partySize: 2 },
            },
          ])
        )
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Tables 4 and 5." }]));
      const drawer = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await drawer.result.current.send("seat Lee");
      });
      expect(drawer.result.current.pendingAction).not.toBeNull();
      const page = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));

      await act(async () => {
        await page.result.current.send("which tables are free?");
      });

      expect(drawer.result.current.pendingAction).toBeNull();
      expect(drawer.result.current.messages[1]).toMatchObject({
        content: "Seat Lee at lml?",
        note: "Cancelled. Nothing was changed.",
      });
    });

    it("notes a pending write as cancelled after a reload, and keeps the note", async () => {
      vi.mocked(streamNDJSON).mockReturnValueOnce(
        mockStream([
          { type: "text", content: "Seat Lee at lml?" },
          {
            type: "action_request",
            actionId: "call-r",
            toolName: "seat_walk_in",
            toolInput: { partySize: 2 },
          },
        ])
      );
      const first = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await first.result.current.send("seat Lee");
      });
      expect(first.result.current.pendingAction).not.toBeNull();
      first.unmount();

      const reloaded = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(reloaded.result.current.pendingAction).toBeNull();
      expect(reloaded.result.current.messages[1]).toMatchObject({
        content: "Seat Lee at lml?",
        note: "Cancelled. Nothing was changed.",
      });
      reloaded.unmount();

      const again = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(again.result.current.messages[1]?.note).toBe("Cancelled. Nothing was changed.");
    });

    it("keeps the pending mark when a second chat mounts beside the one holding the card", async () => {
      vi.mocked(streamNDJSON).mockReturnValueOnce(
        mockStream([
          { type: "text", content: "Seat Lee at lml?" },
          {
            type: "action_request",
            actionId: "call-s",
            toolName: "seat_walk_in",
            toolInput: { partySize: 2 },
          },
        ])
      );
      const drawer = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await drawer.result.current.send("seat Lee");
      });
      const page = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(page.result.current.messages[1]?.note).toBeUndefined();
      page.unmount();
      drawer.unmount();

      const reloaded = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(reloaded.result.current.messages[1]?.note).toBe("Cancelled. Nothing was changed.");
    });

    it("reset starts an empty conversation with a new id, here and in storage", async () => {
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Two bookings." }]))
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Hello." }]));
      const { result, unmount } = renderHook(() =>
        useChatStream({ ...createMockProps(), storageKey: KEY })
      );
      await act(async () => {
        await result.current.send("tonight?");
      });

      act(() => {
        result.current.reset();
      });
      expect(result.current.messages).toEqual([]);
      expect(sessionStorage.getItem(KEY)).toBeNull();

      await act(async () => {
        await result.current.send("hi");
      });
      expect(conversationIdOfCall(1)).not.toBe(conversationIdOfCall(0));
      unmount();
    });

    it("keeps a finished turn while the message queued behind it still streams", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      async function* held(content: string): AsyncGenerator<{ type: string; content: string }> {
        await gate;
        yield { type: "text", content };
      }
      async function* never(): AsyncGenerator<{ type: string; content: string }> {
        await new Promise(() => {});
        yield { type: "text", content: "never sent" };
      }
      vi.mocked(streamNDJSON).mockReturnValueOnce(held("Six tables.")).mockReturnValueOnce(never());
      const { result, unmount } = renderHook(() =>
        useChatStream({ ...createMockProps(), storageKey: KEY })
      );

      await act(async () => {
        void result.current.send("how many tables?");
        await Promise.resolve();
      });
      await act(async () => {
        await result.current.send("and free?");
      });
      await act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      unmount();

      const reloaded = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      expect(reloaded.result.current.messages.map((m) => m.content)).toEqual([
        "how many tables?",
        "Six tables.",
      ]);
    });

    /** Yields `lines`, then waits; `end()` finishes it, `abort()` fails it like a transport. */
    function heldStream(lines: Record<string, unknown>[]) {
      let end!: () => void;
      let abort!: () => void;
      const gate = new Promise<void>((resolve, reject) => {
        end = resolve;
        abort = () => reject(new DOMException("aborted", "AbortError"));
      });
      async function* stream(): AsyncGenerator<Record<string, unknown>> {
        yield* lines;
        await gate;
      }
      return { stream: stream(), end, abort };
    }
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("New chat during a reply that has only proposed a write keeps nothing", async () => {
      const held = heldStream([
        { type: "action_request", actionId: "a1", toolName: "create_reservation", toolInput: {} },
      ]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(held.stream);
      const { result } = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        void result.current.send("book Jane Doe");
        await tick();
      });
      await act(async () => {
        result.current.reset();
        held.abort();
        await tick();
      });

      expect(result.current.messages).toEqual([]);
      expect(sessionStorage.getItem(KEY)).toBeNull();
    });

    it("neither sends nor stores a queued message after the chat unmounts", async () => {
      const held = heldStream([{ type: "text", content: "Six tables." }]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(held.stream);
      const { result, unmount } = renderHook(() =>
        useChatStream({ ...createMockProps(), storageKey: KEY })
      );
      await act(async () => {
        void result.current.send("how many tables?");
        await tick();
      });
      await act(async () => {
        await result.current.send("and free?");
      });
      unmount();
      await act(async () => {
        held.end();
        await tick();
      });

      expect(streamNDJSON).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem(KEY)).not.toContain("and free?");
    });

    it("keeps the unconfirmed mark of a confirmed write when a panel without a card finishes a send", async () => {
      const held = heldStream([{ type: "text", content: "Seated." }]);
      const reply = heldStream([{ type: "text", content: "Tables 4 and 5." }]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(
          mockStream([
            { type: "text", content: "Seat Lee at lml?" },
            {
              type: "action_request",
              actionId: "call-u",
              toolName: "seat_walk_in",
              toolInput: { partySize: 2 },
            },
          ])
        )
        .mockReturnValueOnce(reply.stream)
        .mockReturnValueOnce(held.stream);
      const drawer = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await drawer.result.current.send("seat Lee");
      });
      const page = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        void page.result.current.send("which tables are free?");
        await tick();
      });
      await act(async () => {
        void drawer.result.current.confirmAction();
        await tick();
      });
      expect(JSON.parse(sessionStorage.getItem(KEY) ?? "{}").unconfirmed).toEqual([1]);

      await act(async () => {
        reply.end();
        await tick();
      });

      expect(JSON.parse(sessionStorage.getItem(KEY) ?? "{}").unconfirmed).toEqual([1]);
      await act(async () => {
        held.end();
        await tick();
      });
    });

    const proposeSeat = (id: string) =>
      mockStream([
        { type: "text", content: "Seat Lee at lml?" },
        { type: "action_request", actionId: id, toolName: "seat_walk_in", toolInput: {} },
      ]);

    it("keeps the unconfirmed mark when the panel that sends once held and cancelled a card", async () => {
      const held = heldStream([{ type: "text", content: "Seated." }]);
      const reply = heldStream([{ type: "text", content: "Tables." }]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(proposeSeat("call-a"))
        .mockReturnValueOnce(proposeSeat("call-b"))
        .mockReturnValueOnce(reply.stream)
        .mockReturnValueOnce(held.stream);
      const a = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await a.result.current.send("seat Lee");
      });
      await act(async () => {
        a.result.current.cancelAction();
      });
      const b = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await b.result.current.send("seat Kim");
      });
      await act(async () => {
        void a.result.current.send("which tables are free?");
        await tick();
      });
      await act(async () => {
        void b.result.current.confirmAction();
        await tick();
      });
      const marked = JSON.parse(sessionStorage.getItem(KEY) ?? "{}").unconfirmed;
      expect(marked).toHaveLength(1);

      await act(async () => {
        reply.end();
        await tick();
      });

      expect(JSON.parse(sessionStorage.getItem(KEY) ?? "{}").unconfirmed).toEqual(marked);
      await act(async () => {
        held.end();
        await tick();
      });
    });

    it("keeps the unconfirmed mark when the panel that confirmed unmounts mid-write", async () => {
      const held = heldStream([{ type: "text", content: "Seated." }]);
      const reply = heldStream([{ type: "text", content: "Tables." }]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(proposeSeat("call-c"))
        .mockReturnValueOnce(reply.stream)
        .mockReturnValueOnce(held.stream);
      const b = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await b.result.current.send("seat Lee");
      });
      const a = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        void a.result.current.send("which tables are free?");
        await tick();
      });
      await act(async () => {
        void b.result.current.confirmAction();
        await tick();
      });
      b.unmount();

      await act(async () => {
        reply.end();
        await tick();
      });

      expect(JSON.parse(sessionStorage.getItem(KEY) ?? "{}").unconfirmed).toEqual([1]);
      await act(async () => {
        held.end();
        await tick();
      });
    });

    const storedUnconfirmed = () => JSON.parse(sessionStorage.getItem(KEY) ?? "{}").unconfirmed;

    it("clears the confirming panel's own mark once its write succeeds beside another panel", async () => {
      const held = heldStream([{ type: "text", content: "Seated." }]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(proposeSeat("call-d"))
        .mockReturnValueOnce(held.stream);
      const a = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await a.result.current.send("seat Lee");
      });
      renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        void a.result.current.confirmAction();
        await tick();
      });
      expect(storedUnconfirmed()).toEqual([1]);

      await act(async () => {
        held.end();
        await tick();
      });

      expect(storedUnconfirmed()).toEqual([]);
    });

    it("keeps another panel's mark when a reply it began earlier lands mid-write", async () => {
      const held = heldStream([{ type: "text", content: "Seated." }]);
      const reply = heldStream([{ type: "text", content: "Tables." }]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(proposeSeat("call-g"))
        .mockReturnValueOnce(reply.stream)
        .mockReturnValueOnce(held.stream);
      const b = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await b.result.current.send("seat Lee");
      });
      const a = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        void a.result.current.send("free?");
        await tick();
      });
      await act(async () => {
        void b.result.current.confirmAction();
        await tick();
      });
      await act(async () => {
        reply.end();
        await tick();
      });
      const whileBWrites = storedUnconfirmed();
      await act(async () => {
        held.end();
        await tick();
      });

      expect(whileBWrites).toEqual([1]);
      expect(storedUnconfirmed()).toEqual([]);
    });

    it("forgets its own marks on New chat, so a later send keeps another panel's", async () => {
      const held = heldStream([{ type: "text", content: "Seated." }]);
      const reply = heldStream([{ type: "text", content: "Tables." }]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(
          mockStream([
            { type: "text", content: "Book Ana?" },
            {
              type: "action_request",
              actionId: "call-h",
              toolName: "create_reservation",
              toolInput: { guestName: "Ana" },
              fields: [{ field: "guestName", kind: "text", label: "Guest" }],
            },
          ])
        )
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Not sure that saved." }]))
        .mockReturnValueOnce(proposeSeat("call-i"))
        .mockReturnValueOnce(reply.stream)
        .mockReturnValueOnce(held.stream);
      const a = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await a.result.current.send("book Ana");
      });
      await act(async () => {
        await a.result.current.confirmAction();
      });
      expect(storedUnconfirmed()).toEqual([1]);
      await act(async () => {
        a.result.current.reset();
      });
      const b = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await b.result.current.send("seat Lee");
      });
      await act(async () => {
        void a.result.current.send("free?");
        await tick();
      });
      await act(async () => {
        void b.result.current.confirmAction();
        await tick();
      });
      expect(storedUnconfirmed()).toEqual([1]);

      await act(async () => {
        reply.end();
        await tick();
      });
      const whileBWrites = storedUnconfirmed();
      await act(async () => {
        held.end();
        await tick();
      });

      expect(whileBWrites).toEqual([1]);
    });

    it("New chat in one panel ends the reply another panel is still streaming", async () => {
      const held = heldStream([{ type: "text", content: "Two bookings." }]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(held.stream);
      const drawer = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      const page = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        void drawer.result.current.send("tonight?");
        await tick();
      });
      await act(async () => {
        page.result.current.reset();
        held.end();
        await tick();
      });

      expect(drawer.result.current.messages).toEqual([]);
      expect(drawer.result.current.isStreaming).toBe(false);
      expect(sessionStorage.getItem(KEY)).toBeNull();
    });

    const proposal = {
      type: "action_request",
      actionId: "w1",
      toolName: "seat_walk_in",
      toolInput: { partySize: 2 },
    };
    const panel = () => renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
    const CANCELLED = "Cancelled. Nothing was changed.";
    const UNCONFIRMED = "Couldn’t confirm the save. Check before trying again.";

    it("does not restore a write confirmed but still streaming as cancelled", async () => {
      const write = heldStream([]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([proposal]))
        .mockReturnValueOnce(write.stream);
      const first = panel();
      await act(async () => {
        await first.result.current.send("walk-in for 2");
      });
      await act(async () => {
        void first.result.current.confirmAction();
        await tick();
      });
      first.unmount();

      // A reload keeps what is stored and forgets which writes were in flight, which a
      // copy under a new key does too.
      sessionStorage.setItem("chat:reloaded", sessionStorage.getItem(KEY)!);
      const reloaded = renderHook(() =>
        useChatStream({ ...createMockProps(), storageKey: "chat:reloaded" })
      );

      expect(reloaded.result.current.messages.at(-1)?.note).toBe(UNCONFIRMED);
      await act(async () => {
        write.end();
        await tick();
      });
    });

    it("does not restore a confirmed write that was never reported saved as cancelled", async () => {
      const fields = [{ field: "partySize", kind: "number", label: "Party size", value: 2 }];
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([{ ...proposal, fields }]))
        .mockReturnValueOnce(mockStream([{ type: "text", content: "Hmm." }]));
      const first = panel();
      await act(async () => {
        await first.result.current.send("walk-in for 2");
      });
      await act(async () => {
        await first.result.current.confirmAction("w1");
      });
      first.unmount();

      const notes = panel().result.current.messages.map((m) => m.note);
      expect(notes.filter(Boolean)).toEqual([UNCONFIRMED]);
    });

    const contents = (chat: ReturnType<typeof panel>) =>
      chat.result.current.messages.map((m) => m.content);

    it("keeps both turns when two chats send at once", async () => {
      const one = heldStream([{ type: "text", content: "Two bookings." }]);
      const two = heldStream([{ type: "text", content: "Six tables." }]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(one.stream).mockReturnValueOnce(two.stream);
      const drawer = panel();
      const page = panel();
      await act(async () => {
        void drawer.result.current.send("tonight?");
        await tick();
        void page.result.current.send("tables?");
        await tick();
      });
      await act(async () => {
        one.end();
        await tick();
      });
      await act(async () => {
        two.end();
        await tick();
      });

      const both = ["tonight?", "Two bookings.", "tables?", "Six tables."];
      expect(contents(drawer)).toEqual(both);
      expect(contents(page)).toEqual(both);
      expect(contents(panel())).toEqual(both);
      expect(conversationIdOfCall(1)).toBe(conversationIdOfCall(0));
    });

    it("keeps a card on its own reply when another chat's turn lands first", async () => {
      const one = heldStream([{ type: "text", content: "Two bookings." }]);
      const two = heldStream([{ type: "text", content: "Seat them?" }, proposal]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(one.stream).mockReturnValueOnce(two.stream);
      const drawer = panel();
      const page = panel();
      await act(async () => {
        void drawer.result.current.send("tonight?");
        await tick();
        void page.result.current.send("walk-in for 2");
        await tick();
      });
      await act(async () => {
        one.end();
        await tick();
      });
      await act(async () => {
        two.end();
        await tick();
      });
      expect(page.result.current.pendingAction?.actionId).toBe("w1");
      act(() => {
        page.result.current.cancelAction();
      });

      expect(page.result.current.messages.at(-1)).toMatchObject({
        content: "Seat them?",
        note: CANCELLED,
      });
      expect(contents(drawer)).toEqual([
        "tonight?",
        "Two bookings.",
        "walk-in for 2",
        "Seat them?",
      ]);
    });

    /** Sends on a chat, then unmounts it while the reply is still streaming. */
    async function leaveMidReply(content = "tonight?") {
      const chat = panel();
      await act(async () => {
        void chat.result.current.send(content);
        await tick();
      });
      chat.unmount();
    }

    it("saves a reply that finishes after its chat is gone", async () => {
      const held = heldStream([{ type: "text", content: "Two bookings." }]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(held.stream);
      await leaveMidReply();
      const drawer = panel();
      await act(async () => {
        held.end();
        await tick();
      });

      expect(contents(drawer)).toEqual(["tonight?", "Two bookings."]);
      expect(contents(panel())).toEqual(["tonight?", "Two bookings."]);
    });

    it("saves the outcome of a confirmed write that finishes after its chat is gone", async () => {
      const write = heldStream([
        { type: "tool_status", tool: "seat_walk_in", status: "complete" },
        { type: "text", content: "Seated at table 4." },
      ]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([proposal]))
        .mockReturnValueOnce(write.stream);
      const chat = panel();
      await act(async () => {
        await chat.result.current.send("walk-in for 2");
      });
      await act(async () => {
        void chat.result.current.confirmAction();
        await tick();
      });
      chat.unmount();
      await act(async () => {
        write.end();
        await tick();
      });

      const reloaded = panel();
      expect(contents(reloaded).at(-1)).toBe("Seated at table 4.");
      expect(reloaded.result.current.messages.some((m) => m.note)).toBe(false);
    });

    it("saves a proposal that arrives after its chat is gone as abandoned", async () => {
      const held = heldStream([proposal]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(held.stream);
      await leaveMidReply("walk-in for 2");
      await act(async () => {
        held.end();
        await tick();
      });

      expect(panel().result.current.messages.at(-1)).toMatchObject({ note: CANCELLED });
    });

    it.each([
      ["sign-out cleared storage", () => sessionStorage.clear()],
      [
        "New chat in another panel",
        () => {
          const other = panel();
          act(() => other.result.current.reset());
        },
      ],
    ])("does not re-save a reply that ends after %s", async (_name, clear) => {
      const held = heldStream([{ type: "text", content: "Two bookings." }]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(held.stream);
      await leaveMidReply();
      clear();
      await act(async () => {
        held.end();
        await tick();
      });

      expect(sessionStorage.length).toBe(0);
    });

    it("notes a proposal that arrives after its chat is gone on a chat still mounted", async () => {
      const held = heldStream([proposal]);
      vi.mocked(streamNDJSON).mockReturnValueOnce(held.stream);
      const drawer = panel();
      await leaveMidReply("walk-in for 2");
      await act(async () => {
        held.end();
        await tick();
      });

      expect(drawer.result.current.messages.at(-1)).toMatchObject({ note: CANCELLED });
    });

    const booking = {
      type: "action_request",
      actionId: "call-c",
      toolName: "create_reservation",
      toolInput: { guestName: "Ana" },
    };
    const bookingFields = [{ field: "guestName", kind: "text", label: "Guest" }];

    it("New chat waits in every chat on the key while one of them confirms a write", async () => {
      const held = heldStream([{ type: "text", content: "Saved." }]);
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([booking]))
        .mockReturnValueOnce(held.stream);
      const mount = () =>
        renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      const drawer = mount();
      const page = mount();
      await act(async () => {
        await drawer.result.current.send("book Ana");
      });

      let confirming!: Promise<void>;
      await act(async () => {
        confirming = drawer.result.current.confirmAction();
        await tick();
      });
      const late = mount();
      expect(page.result.current.isConfirming).toBe(true);
      expect(late.result.current.isConfirming).toBe(true);

      const before = sessionStorage.getItem(KEY);
      act(() => {
        page.result.current.reset();
      });
      expect(page.result.current.messages.length).toBeGreaterThan(0);
      expect(sessionStorage.getItem(KEY)).toBe(before);

      await act(async () => {
        held.end();
        await confirming;
      });
      expect(page.result.current.isConfirming).toBe(false);
      expect(late.result.current.isConfirming).toBe(false);
      act(() => {
        page.result.current.reset();
      });
      expect(drawer.result.current.messages).toEqual([]);
      expect(sessionStorage.getItem(KEY)).toBeNull();
    });

    it.each([
      ["without fields", booking],
      ["with fields", { ...booking, fields: bookingFields }],
    ])(
      "stops confirming once a confirm %s reports, though a queued reply still streams",
      async (_name, proposed) => {
        const confirmReply = heldStream([
          { type: "tool_status", tool: "create_reservation", status: "complete" },
          { type: "text", content: "Saved." },
        ]);
        const queuedReply = heldStream([{ type: "text", content: "Six" }]);
        vi.mocked(streamNDJSON)
          .mockReturnValueOnce(mockStream([proposed]))
          .mockReturnValueOnce(confirmReply.stream)
          .mockReturnValueOnce(queuedReply.stream);
        const drawer = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
        const page = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
        await act(async () => {
          await drawer.result.current.send("book Ana");
        });

        let confirming!: Promise<void>;
        await act(async () => {
          confirming = drawer.result.current.confirmAction();
          await tick();
        });
        await act(async () => {
          await drawer.result.current.send("how many tables?");
        });
        await act(async () => {
          confirmReply.end();
          await tick();
        });

        expect(streamNDJSON).toHaveBeenCalledTimes(3);
        expect(drawer.result.current.isStreaming).toBe(true);
        expect(drawer.result.current.isConfirming).toBe(false);
        expect(page.result.current.isConfirming).toBe(false);

        await act(async () => {
          queuedReply.end();
          await confirming;
        });
      }
    );

    it("New chat is enabled again after a confirm request that rejects", async () => {
      let fail!: (reason: Error) => void;
      const gate = new Promise<void>((_resolve, reject) => {
        fail = reject;
      });
      async function* failing(): AsyncGenerator<Record<string, unknown>> {
        yield* [];
        await gate;
      }
      vi.mocked(streamNDJSON)
        .mockReturnValueOnce(mockStream([booking]))
        .mockReturnValueOnce(failing());
      const { result } = renderHook(() => useChatStream({ ...createMockProps(), storageKey: KEY }));
      await act(async () => {
        await result.current.send("book Ana");
      });

      let confirming!: Promise<void>;
      await act(async () => {
        confirming = result.current.confirmAction();
        await tick();
      });
      expect(result.current.isConfirming).toBe(true);

      await act(async () => {
        fail(new Error("network down"));
        await confirming;
      });
      expect(result.current.isConfirming).toBe(false);
      act(() => {
        result.current.reset();
      });
      expect(result.current.messages).toEqual([]);
    });

    it("stores nothing without a storageKey", async () => {
      vi.mocked(streamNDJSON).mockReturnValueOnce(mockStream([{ type: "text", content: "ok" }]));
      const { result } = renderHook(() => useChatStream(createMockProps()));
      await act(async () => {
        await result.current.send("hi");
      });
      expect(sessionStorage.length).toBe(0);
    });
  });
});
