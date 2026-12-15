import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearConversation,
  loadConversation,
  saveConversation,
  subscribeToConversation,
} from "./conversationStore";

const KEY = "chat:test";

describe("conversationStore", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("returns null when nothing is stored", () => {
    expect(loadConversation(KEY)).toBeNull();
  });

  it("round-trips a conversation, with its elements, cards and notes", () => {
    const conversation = {
      conversationId: "c1",
      messages: [
        { role: "user" as const, content: "tonight?" },
        {
          role: "assistant" as const,
          content: "Two bookings.",
          note: "Cancelled.",
          elements: [{ id: "e1", type: "Stat", props: { value: 2 } }],
          cards: [{ cardId: "k1", toolName: "search_guests", title: "Ana", fields: [] }],
        },
      ],
    };
    saveConversation(KEY, conversation, {});
    expect(loadConversation(KEY)).toEqual(conversation);
  });

  it("keeps the id of the stored copy, and ignores one that is not text", () => {
    saveConversation(KEY, { conversationId: "c1", remoteId: "r1", messages: [] }, {});
    expect(loadConversation(KEY)?.remoteId).toBe("r1");

    saveConversation(KEY, { conversationId: "c1", syncedThrough: "k9", messages: [] }, {});
    expect(loadConversation(KEY)?.syncedThrough).toBe("k9");

    sessionStorage.setItem(
      KEY,
      JSON.stringify({ conversationId: "c1", remoteId: 4, messages: [] })
    );
    expect(loadConversation(KEY)).toEqual({ conversationId: "c1", messages: [] });
  });

  it.each([
    ["not JSON", "{oops"],
    ["no messages array", JSON.stringify({ conversationId: "c1", messages: "x" })],
    ["no conversation id", JSON.stringify({ messages: [] })],
    [
      "a message with an unknown role",
      JSON.stringify({ conversationId: "c1", messages: [{ role: "system", content: "x" }] }),
    ],
    [
      "a message without text",
      JSON.stringify({ conversationId: "c1", messages: [{ role: "user" }] }),
    ],
  ])("ignores stored data that is %s", (_name, raw) => {
    sessionStorage.setItem(KEY, raw);
    expect(loadConversation(KEY)).toBeNull();
  });

  it("tells other subscribers of the same key about a save, but not the saver", () => {
    const mine = {};
    const onMine = vi.fn();
    const onOther = vi.fn();
    const onOtherKey = vi.fn();
    subscribeToConversation(KEY, mine, onMine);
    const unsubscribe = subscribeToConversation(KEY, {}, onOther);
    subscribeToConversation("chat:elsewhere", {}, onOtherKey);

    saveConversation(KEY, { conversationId: "c1", messages: [] }, mine);

    expect(onOther).toHaveBeenCalledTimes(1);
    expect(onMine).not.toHaveBeenCalled();
    expect(onOtherKey).not.toHaveBeenCalled();

    unsubscribe();
    saveConversation(KEY, { conversationId: "c1", messages: [] }, mine);
    expect(onOther).toHaveBeenCalledTimes(1);
  });

  it("clears a conversation and tells other subscribers", () => {
    const onOther = vi.fn();
    saveConversation(KEY, { conversationId: "c1", messages: [] }, {});
    subscribeToConversation(KEY, {}, onOther);

    clearConversation(KEY, {});

    expect(loadConversation(KEY)).toBeNull();
    expect(onOther).toHaveBeenCalledTimes(1);
  });

  it("keeps working when storage refuses the write", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      expect(() => saveConversation(KEY, { conversationId: "c1", messages: [] }, {})).not.toThrow();
    } finally {
      setItem.mockRestore();
    }
  });
});
