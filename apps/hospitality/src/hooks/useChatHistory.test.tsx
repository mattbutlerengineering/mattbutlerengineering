import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiClientError } from "@mbe/api-client";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatHistoryPanel } from "./useChatHistory.js";
import { useChatRemote } from "./useChatRemote.js";

const h = vi.hoisted(() => ({
  venueId: "v1",
  toast: vi.fn(),
  api: {
    chatConversations: {
      list: vi.fn(),
      remove: vi.fn(),
      create: vi.fn(),
      putMessage: vi.fn(),
    },
  },
}));

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: { id: h.venueId } }),
}));
vi.mock("./useApiClient.js", () => ({ useApiClient: () => h.api }));
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useToast: () => ({ toast: h.toast }),
}));

const chat = (id: string) => ({ id, title: `Chat ${id}`, updatedAt: "2026-06-01T18:00:00.000Z" });
const store = (key: string, remoteId: string) =>
  sessionStorage.setItem(key, JSON.stringify({ conversationId: "x", messages: [], remoteId }));
const ids = (panel: ReturnType<typeof useChatHistoryPanel>) =>
  panel.history.conversations.map((c) => c.id);

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    ({ storageKey }: { storageKey: string }) => ({
      panel: useChatHistoryPanel(storageKey),
      remote: useChatRemote(),
    }),
    { wrapper, initialProps: { storageKey: "chat:v1" } }
  );
}

beforeEach(() => {
  sessionStorage.clear();
  h.venueId = "v1";
  h.toast.mockReset();
  h.api.chatConversations.list.mockReset().mockResolvedValue([chat("c1"), chat("c2")]);
  h.api.chatConversations.remove.mockReset().mockResolvedValue(undefined);
  h.api.chatConversations.putMessage.mockReset().mockResolvedValue(undefined);
});

describe("useChatHistoryPanel (#14671)", () => {
  it("lists a new chat once its first message is saved", async () => {
    const { result } = setup();
    await waitFor(() => expect(ids(result.current.panel)).toEqual(["c1", "c2"]));

    h.api.chatConversations.list.mockResolvedValue([chat("c3"), chat("c1"), chat("c2")]);
    await act(() =>
      result.current.remote!.putMessage("c3", "k1", { role: "user", content: "Hello" })
    );

    await waitFor(() => expect(ids(result.current.panel)).toEqual(["c3", "c1", "c2"]));
  });

  it("keeps the loaded chats when a refresh fails", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.panel.history.state).toBe("ready"));

    h.api.chatConversations.list.mockRejectedValue(new Error("offline"));
    await act(async () => result.current.panel.history.onRetry?.());

    await waitFor(() => expect(h.api.chatConversations.list).toHaveBeenCalledTimes(2));
    expect(result.current.panel.history.state).toBe("ready");
    expect(ids(result.current.panel)).toEqual(["c1", "c2"]);
  });

  it("says so when the first read fails", async () => {
    h.api.chatConversations.list.mockRejectedValue(new Error("offline"));
    const { result } = setup();
    await waitFor(() => expect(result.current.panel.history.state).toBe("error"));
  });

  it("keeps the open chat and says so when a delete fails", async () => {
    store("chat:v1", "c1");
    h.api.chatConversations.remove.mockRejectedValue(new Error("offline"));
    const { result } = setup();
    await waitFor(() => expect(result.current.panel.history.state).toBe("ready"));

    await act(async () => result.current.panel.history.onDelete("c1"));

    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Chat not deleted.", variant: "error" })
      )
    );
    expect(result.current.panel.history.activeId).toBe("c1");
    expect(result.current.panel.sessionRevision).toBe(0);
  });

  it("takes a chat already deleted elsewhere off the list", async () => {
    store("chat:v1", "c1");
    h.api.chatConversations.remove.mockRejectedValue(
      new ApiClientError({ type: "about:blank", title: "Not found", status: 404, detail: "" })
    );
    const { result } = setup();
    await waitFor(() => expect(ids(result.current.panel)).toEqual(["c1", "c2"]));

    h.api.chatConversations.list.mockResolvedValue([chat("c2")]);
    await act(async () => result.current.panel.history.onDelete("c1"));

    await waitFor(() => expect(ids(result.current.panel)).toEqual(["c2"]));
    expect(result.current.panel.history.activeId).toBeUndefined();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("starts a fresh chat once the open one is deleted", async () => {
    store("chat:v1", "c1");
    const { result } = setup();
    await waitFor(() => expect(result.current.panel.history.state).toBe("ready"));

    await act(async () => result.current.panel.history.onDelete("c1"));

    await waitFor(() => expect(result.current.panel.sessionRevision).toBe(1));
    expect(result.current.panel.history.activeId).toBeUndefined();
    expect(result.current.panel.skipAutoLoad).toBe(true);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("loads the other venue's last chat after New chat at this one", async () => {
    const { result, rerender } = setup();
    act(() => result.current.panel.history.onNew());
    expect(result.current.panel.skipAutoLoad).toBe(true);

    h.venueId = "v2";
    rerender({ storageKey: "chat:v2" });
    expect(result.current.panel.skipAutoLoad).toBe(false);
  });

  it("keeps a new chat new after another one is started at the other venue", () => {
    const { result, rerender } = setup();
    act(() => result.current.panel.history.onNew());
    h.venueId = "v2";
    rerender({ storageKey: "chat:v2" });
    act(() => result.current.panel.history.onNew());

    h.venueId = "v1";
    rerender({ storageKey: "chat:v1" });
    expect(result.current.panel.skipAutoLoad).toBe(true);
  });

  it("marks the other venue's own open chat after one was opened here", async () => {
    store("chat:v2", "d1");
    const { result, rerender } = setup();
    act(() => result.current.panel.history.onOpen("c1"));
    expect(result.current.panel.history.activeId).toBe("c1");

    h.venueId = "v2";
    rerender({ storageKey: "chat:v2" });
    expect(result.current.panel.history.activeId).toBe("d1");
  });
});
