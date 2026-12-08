import { describe, expect, it } from "vitest";
import { withNoteOnReply } from "./pendingActions";
import type { ChatMessage } from "./useChatStream";

const reply = (note?: string): ChatMessage =>
  ({ role: "assistant", content: "ok", ...(note ? { note } : {}) }) as ChatMessage;

describe("withNoteOnReply", () => {
  it("adds a note to the reply at the index", () => {
    expect(withNoteOnReply([reply()], 0, "Saved?")[0]?.note).toBe("Saved?");
  });

  it("does not repeat a note the reply already carries", () => {
    const once = withNoteOnReply([reply()], 0, "Couldn't confirm the save.");
    const twice = withNoteOnReply(once, 0, "Couldn't confirm the save.");
    expect(twice[0]?.note).toBe("Couldn't confirm the save.");
  });

  it("still joins a different note", () => {
    const list = withNoteOnReply([reply("A.")], 0, "B.");
    expect(list[0]?.note).toBe("A. B.");
  });
});
