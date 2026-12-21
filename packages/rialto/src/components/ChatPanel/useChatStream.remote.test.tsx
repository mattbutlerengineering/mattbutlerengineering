import { renderHook, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  it("sends the server remoteId as conversationId on turn 1 and turn 2 so server recentEntities resolves", async () => {
    stream
      .mockReturnValueOnce(lines([{ type: "text", content: "Found Maria." }]))
      .mockReturnValueOnce(lines([{ type: "text", content: "Moved her." }]));
    const remote = remoteWith({ create: vi.fn(async () => "srv-conv-42") });
    const { result } = renderHook(() => useChatStream(options(remote)));

    await act(() => result.current.send("Find Maria"));
    await waitFor(() => expect(remote.putMessage).toHaveBeenCalledTimes(2));

    await act(() => result.current.send("Move her to 8:15"));

    const turn1Body = stream.mock.calls[0]![0].body as Record<string, unknown>;
    const turn2Body = stream.mock.calls[1]![0].body as Record<string, unknown>;
    expect(remote.create).toHaveBeenCalledTimes(1);
    expect(turn1Body.conversationId).toBe("srv-conv-42");
    expect(turn2Body.conversationId).toBe("srv-conv-42");
  });

  it("sends the loaded remoteId as conversationId when resuming an existing synced conversation", async () => {
    stream.mockReturnValueOnce(lines([{ type: "text", content: "Moved." }]));
    const remote = remoteWith({
      load: vi.fn(async () => ({
        conversationId: "srv-existing-9",
        messages: [stored(0, "user", "hi"), stored(1, "assistant", "hello")],
      })),
    });
    const { result } = renderHook(() => useChatStream(options(remote)));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    await act(() => result.current.send("follow up"));

    const body = stream.mock.calls[0]![0].body as Record<string, unknown>;
    expect(body.conversationId).toBe("srv-existing-9");
    expect(remote.create).not.toHaveBeenCalled();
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

  describe("confirming", () => {
    const FIELDS = [{ field: "day", kind: "text" as const, label: "Day", value: "mon" }];
    const PAGE_WITH_CARD = {
      conversationId: "r1",
      messages: [
        stored(0, "user", "close mondays"),
        stored(1, "assistant", "Close Mondays?", {
          proposalState: "pending" as const,
          toolState: { proposals: [{ action: { ...ACTION, fields: FIELDS } }] },
        }),
      ],
    };

    it("waits for the stored copy to hold unconfirmed before the confirm request goes out", async () => {
      stream.mockReturnValue(lines([{ type: "text", content: "Done." }]));
      let release: () => void = () => {};
      const setProposal = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          })
      );
      const remote = remoteWith({ load: vi.fn(async () => PAGE_WITH_CARD), setProposal });
      const { result } = renderHook(() => useChatStream(options(remote)));
      await waitFor(() => expect(result.current.proposals).toHaveLength(1));

      let confirming: Promise<void> = Promise.resolve();
      act(() => {
        confirming = result.current.confirmAction();
      });
      await waitFor(() => expect(setProposal).toHaveBeenCalledWith("r1", "k1", "unconfirmed"));
      expect(stream).not.toHaveBeenCalled();

      release();
      await act(() => confirming);

      expect(stream).toHaveBeenCalledTimes(1);
    });

    it("does not send the confirm when the stored copy cannot be told, and never offers it as pending again", async () => {
      const setProposal = vi.fn(async () => Promise.reject(new Error("offline")));
      const remote = remoteWith({ load: vi.fn(async () => PAGE_WITH_CARD), setProposal });
      const { result } = renderHook(() => useChatStream(options(remote)));
      await waitFor(() => expect(result.current.proposals).toHaveLength(1));

      await act(() => result.current.confirmAction());

      expect(stream).not.toHaveBeenCalled();
      expect(result.current.proposals[0]?.formError).toMatch(/confirm the save/i);
      expect(result.current.isConfirming).toBe(false);
      expect(loadConversation(KEY)?.unconfirmed).toEqual([1]);
      expect(loadConversation(KEY)?.pending ?? []).toEqual([]);
    });
  });

  describe("staying in step with another tab", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    function latestWith(count: number) {
      return {
        conversationId: "r1",
        messages: Array.from({ length: count }, (_, i) =>
          stored(i, i % 2 === 0 ? "user" : "assistant", `m${i}`)
        ),
      };
    }

    it("picks up turns another tab stored, once every 15 seconds, without duplicates", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const load = vi
        .fn<ChatRemote["load"]>()
        .mockResolvedValueOnce(latestWith(2))
        .mockResolvedValue(latestWith(4));
      const { result } = renderHook(() => useChatStream(options(remoteWith({ load }))));
      await waitFor(() => expect(result.current.messages).toHaveLength(2));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(result.current.messages.map((m) => m.key)).toEqual(["k0", "k1", "k2", "k3"]);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(result.current.messages).toHaveLength(4);
      expect(load).toHaveBeenCalledTimes(3);
    });

    it("does not look while the page is hidden or a reply is streaming", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const load = vi.fn<ChatRemote["load"]>().mockResolvedValue(latestWith(2));
      const { result } = renderHook(() => useChatStream(options(remoteWith({ load }))));
      await waitFor(() => expect(result.current.messages).toHaveLength(2));
      load.mockClear();

      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(load).not.toHaveBeenCalled();
      visibility.mockRestore();

      stream.mockReturnValue(
        (async function* () {
          await new Promise(() => {});
          yield { type: "text", content: "never" };
        })()
      );
      act(() => {
        void result.current.send("hi");
      });
      await waitFor(() => expect(result.current.isStreaming).toBe(true));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(load).not.toHaveBeenCalled();
    });

    it("stops looking when the chat goes away", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const load = vi.fn<ChatRemote["load"]>().mockResolvedValue(latestWith(2));
      const { result, unmount } = renderHook(() => useChatStream(options(remoteWith({ load }))));
      await waitFor(() => expect(result.current.messages).toHaveLength(2));
      load.mockClear();

      unmount();
      await vi.advanceTimersByTimeAsync(45_000);

      expect(load).not.toHaveBeenCalled();
    });

    it("leaves a proposal another tab holds with that tab: no card here, no change to it", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const withProposal = {
        conversationId: "r1",
        messages: [
          ...latestWith(2).messages,
          stored(2, "user", "m2"),
          stored(3, "assistant", "m3", {
            proposalState: "pending" as const,
            toolState: { proposals: [{ action: ACTION }] },
          }),
        ],
      };
      const load = vi
        .fn<ChatRemote["load"]>()
        .mockResolvedValueOnce(latestWith(2))
        .mockResolvedValue(withProposal);
      const remote = remoteWith({ load });
      const { result } = renderHook(() => useChatStream(options(remote)));
      await waitFor(() => expect(result.current.messages).toHaveLength(2));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });

      expect(result.current.messages).toHaveLength(4);
      expect(result.current.pendingAction).toBeNull();
      expect(remote.setProposal).not.toHaveBeenCalled();
    });
  });
});
