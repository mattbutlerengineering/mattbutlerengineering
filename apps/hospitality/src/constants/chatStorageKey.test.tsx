import { beforeEach, describe, expect, it } from "vitest";
import { chatStorageKey, clearChatConversations } from "./chatStorageKey.js";

describe("chatStorageKey", () => {
  it("is one key per signed-in user and venue", () => {
    expect(chatStorageKey("auth0|u1", "v1")).toBe("mbe-hospitality-chat:auth0|u1:v1");
    expect(chatStorageKey("auth0|u1", "v2")).not.toBe(chatStorageKey("auth0|u1", "v1"));
    expect(chatStorageKey("auth0|u2", "v1")).not.toBe(chatStorageKey("auth0|u1", "v1"));
  });

  it("is undefined until both the user and the venue are known", () => {
    expect(chatStorageKey(undefined, "v1")).toBeUndefined();
    expect(chatStorageKey("auth0|u1", undefined)).toBeUndefined();
  });
});

describe("clearChatConversations", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("removes every kept conversation and nothing else", () => {
    sessionStorage.setItem("mbe-hospitality-chat:auth0|u1:v1", "{}");
    sessionStorage.setItem("mbe-hospitality-chat:auth0|u1:v2", "{}");
    sessionStorage.setItem("something-else", "kept");

    clearChatConversations();

    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem("something-else")).toBe("kept");
  });
});
