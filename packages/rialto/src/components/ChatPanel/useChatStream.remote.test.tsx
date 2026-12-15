import { renderHook, act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConversation, saveConversation } from "./conversationStore";
import type { ChatRemote, RemoteChatMessage } from "./types";
import { useChatStream, type ChatStreamFn } from "./useChatStream.js";

const KEY = "chat:remote";
const ACTION = { actionId: "a1", toolName: "update_hours", toolInput: { day: "mon" } };
const stream = vi.fn<ChatStreamFn>();

async function* lines<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

function remoteWith(over: Partial<ChatRemote> = {}): ChatRemote {
  return {
    load: vi.fn(async () => null),
    loadEarlier: vi.fn(async () => null),
    create: vi.fn(async () => "r1"),
    putMessage: vi.fn(async () => {}),
    setProposal: vi.fn(async () => {}),
    ...over,
  };
}

function options(remote: ChatRemote) {
  return {
    api: "/api/gen/agent",
    stream,
    getAccessToken: () => "token",
    domainContext: { schemas: [] },
    storageKey: KEY,
    remote,
  };
}

function stored(
  position: number,
  role: string,
  content: string,
  extra: Partial<RemoteChatMessage> = {}
): RemoteChatMessage {
  return { position, key: `k${position}`, role, content, ...extra };
}

const PENDING_PAGE = {
  conversationId: "r1",
  messages: [
    stored(0, "user", "close mondays"),
    stored(1, "assistant", "Close Mondays?", {
      proposalState: "pending",
      toolState: { proposals: [{ action: ACTION, context: { venueId: "v1" } }] },
    }),
  ],
};

describe("useChatStream with a remote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("shows the stored conversation on a tab with none, and keeps it as the tab copy", async () => {
    const remote = remoteWith({ load: vi.fn(async () => PENDING_PAGE) });

    const { result } = renderHook(() => useChatStream(options(remote)));

    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    expect(result.current.messages[0]).toMatchObject({ content: "close mondays", key: "k0" });
    expect(loadConversation(KEY)?.messages).toHaveLength(2);
    expect(loadConversation(KEY)?.remoteId).toBe("r1");
  });

  it("resumes a pending proposal pending, and confirming sends the existing confirm request", async () => {
    stream.mockReturnValue(lines([{ type: "text", content: "Done." }]));
    const remote = remoteWith({ load: vi.fn(async () => PENDING_PAGE) });
    const { result } = renderHook(() => useChatStream(options(remote)));
    await waitFor(() => expect(result.current.pendingAction).toEqual(ACTION));

    await act(() => result.current.confirmAction());

    const body = stream.mock.calls[0]![0].body as Record<string, unknown>;
    expect(body.actionConfirm).toEqual({
      actionId: "a1",
      toolName: "update_hours",
      toolInput: { day: "mon" },
    });
    expect(body.venueId).toBe("v1");
    await waitFor(() => expect(remote.setProposal).toHaveBeenCalledWith("r1", "k1", "unconfirmed"));
  });

  it("resumes an unconfirmed write as unconfirmed and sends nothing", async () => {
    const remote = remoteWith({
      load: vi.fn(async () => ({
        conversationId: "r1",
        messages: [
          stored(0, "user", "close mondays"),
          stored(1, "assistant", "Close Mondays?", {
            proposalState: "unconfirmed",
            toolState: { proposals: [{ action: ACTION }] },
          }),
        ],
      })),
    });
    const { result } = renderHook(() => useChatStream(options(remote)));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    expect(result.current.pendingAction).toBeNull();
    expect(result.current.proposals).toEqual([]);
    expect(result.current.messages[1]?.note).toMatch(/confirm the save/i);
    await act(() => result.current.confirmAction());
    await act(() => result.current.retry());
    expect(stream).not.toHaveBeenCalled();
  });

  it("falls back to the tab copy when the stored copy cannot be read", async () => {
    saveConversation(
      KEY,
      {
        conversationId: "c1",
        remoteId: "r1",
        messages: [{ role: "user", content: "typed offline", key: "kx" }],
      },
      {}
    );
    const remote = remoteWith({ load: vi.fn(async () => Promise.reject(new Error("offline"))) });

    const { result } = renderHook(() => useChatStream(options(remote)));
    await act(async () => {});

    expect(result.current.messages.map((m) => m.content)).toEqual(["typed offline"]);
  });

  it("keeps a tab-only message and does not double one both copies hold", async () => {
    saveConversation(
      KEY,
      {
        conversationId: "c1",
        remoteId: "r1",
        messages: [
          { role: "user", content: "close mondays", key: "k0" },
          { role: "assistant", content: "Close Mondays?", key: "k1" },
          { role: "user", content: "written offline", key: "k2" },
          { role: "assistant", content: "ok", key: "k3" },
        ],
      },
      {}
    );
    const remote = remoteWith({
      load: vi.fn(async () => ({
        conversationId: "r1",
        messages: [stored(0, "user", "close mondays"), stored(1, "assistant", "Close Mondays?")],
      })),
    });

    const { result } = renderHook(() => useChatStream(options(remote)));
    await act(async () => {});

    expect(result.current.messages.map((m) => m.key)).toEqual(["k0", "k1", "k2", "k3"]);
  });

  it("asks the stored copy only for a tab that has none of its own", async () => {
    saveConversation(
      KEY,
      { conversationId: "c1", messages: [{ role: "user", content: "hi", key: "k0" }] },
      {}
    );
    const remote = remoteWith();

    renderHook(() => useChatStream(options(remote)));
    await act(async () => {});

    expect(remote.load).not.toHaveBeenCalled();
  });

  it("stores each turn once under its own key, the user turn and the reply", async () => {
    stream.mockReturnValue(lines([{ type: "text", content: "Hello." }]));
    const remote = remoteWith();
    const { result } = renderHook(() => useChatStream(options(remote)));

    await act(() => result.current.send("hi"));

    await waitFor(() => expect(remote.putMessage).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(remote.putMessage).mock.calls;
    expect(calls[0]![2]).toMatchObject({ role: "user", content: "hi" });
    expect(calls[1]![2]).toMatchObject({ role: "assistant", content: "Hello." });
    expect(new Set(calls.map((c) => c[1])).size).toBe(2);
    expect(calls[0]![1]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("never sends the key or stored state to the model", async () => {
    stream.mockReturnValue(lines([{ type: "text", content: "Hello." }]));
    const { result } = renderHook(() => useChatStream(options(remoteWith())));

    await act(() => result.current.send("hi"));

    const body = stream.mock.calls[0]![0].body as { messages: unknown[] };
    expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("pages back: loads earlier messages ahead of the latest page", async () => {
    const remote = remoteWith({
      load: vi.fn(async () => ({
        conversationId: "r1",
        messages: [stored(2, "user", "third"), stored(3, "assistant", "fourth")],
      })),
      loadEarlier: vi.fn(async () => ({
        conversationId: "r1",
        messages: [stored(0, "user", "first"), stored(1, "assistant", "second")],
      })),
    });
    const { result } = renderHook(() => useChatStream(options(remote)));
    await waitFor(() => expect(result.current.hasEarlier).toBe(true));

    await act(() => result.current.loadEarlier());

    expect(remote.loadEarlier).toHaveBeenCalledWith("r1", 2);
    expect(result.current.messages.map((m) => m.content)).toEqual([
      "first",
      "second",
      "third",
      "fourth",
    ]);
    expect(result.current.hasEarlier).toBe(false);
  });
});
