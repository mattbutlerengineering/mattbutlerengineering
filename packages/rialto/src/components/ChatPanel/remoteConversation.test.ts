import { describe, expect, it } from "vitest";
import { fromRemote, mergeUnsynced, sentStates, toToolState } from "./remoteConversation";
import type { ChatMessage, RemoteChatMessage } from "./types";

const NOTES = { actionCancelled: "Cancelled.", actionNotSaved: "Not saved." };
const ACTION = { actionId: "a1", toolName: "update_hours", toolInput: { day: "mon" } };

function stored(over: Partial<RemoteChatMessage> & Pick<RemoteChatMessage, "key">) {
  return { position: 0, role: "assistant", content: "x", ...over };
}

describe("toToolState", () => {
  it("keeps what the chat shows besides text, role and key, and the proposals", () => {
    const message: ChatMessage = {
      role: "assistant",
      content: "Done",
      key: "k1",
      followUps: ["More?"],
      traceId: "t1",
    };
    expect(toToolState(message, [{ action: ACTION, context: { venueId: "v1" } }], false)).toEqual({
      extras: { followUps: ["More?"], traceId: "t1" },
      proposals: [{ action: ACTION, context: { venueId: "v1" } }],
    });
  });

  it("records that a confirmed write was saved", () => {
    expect(toToolState({ role: "assistant", content: "x", key: "k" }, [], true).saved).toBe(true);
  });
});

describe("fromRemote", () => {
  it("restores messages with their key and extras", () => {
    const { messages, entries } = fromRemote(
      [
        stored({ key: "k1", role: "user", content: "hi" }),
        stored({ key: "k2", position: 1, toolState: { extras: { followUps: ["Again"] } } }),
      ],
      NOTES
    );
    expect(messages).toEqual([
      { role: "user", content: "hi", key: "k1" },
      { role: "assistant", content: "x", key: "k2", followUps: ["Again"] },
    ]);
    expect(entries).toEqual([]);
  });

  it("resumes a pending proposal as a pending entry on its reply", () => {
    const { messages, entries } = fromRemote(
      [
        stored({ key: "k1", role: "user", content: "close mondays" }),
        stored({
          key: "k2",
          proposalState: "pending",
          toolState: { proposals: [{ action: ACTION, context: { venueId: "v1" } }] },
        }),
      ],
      NOTES
    );
    expect(entries).toEqual([{ action: ACTION, context: { venueId: "v1" }, at: 1 }]);
    expect(messages[1]?.note).toBeUndefined();
  });

  it("resumes an unconfirmed write as a note, with no entry that could be sent", () => {
    const { messages, entries } = fromRemote(
      [
        stored({
          key: "k2",
          proposalState: "unconfirmed",
          toolState: { proposals: [{ action: ACTION }] },
        }),
      ],
      NOTES
    );
    expect(entries).toEqual([]);
    expect(messages[0]?.note).toBe("Not saved.");
  });

  it("does not call an unconfirmed write that was later reported saved unsaved", () => {
    const { messages } = fromRemote(
      [stored({ key: "k2", proposalState: "unconfirmed", toolState: { saved: true } })],
      NOTES
    );
    expect(messages[0]?.note).toBeUndefined();
  });

  it("notes a cancelled proposal and leaves a confirmed one alone", () => {
    const { messages } = fromRemote(
      [
        stored({ key: "k1", proposalState: "cancelled" }),
        stored({ key: "k2", position: 1, proposalState: "confirmed" }),
      ],
      NOTES
    );
    expect(messages.map((m) => m.note)).toEqual(["Cancelled.", undefined]);
  });

  it("drops a pending proposal whose stored action is unusable instead of guessing", () => {
    const { entries } = fromRemote(
      [stored({ key: "k", proposalState: "pending", toolState: { proposals: [{ action: {} }] } })],
      NOTES
    );
    expect(entries).toEqual([]);
  });

  it("skips a message with an unknown role", () => {
    const { messages } = fromRemote([stored({ key: "k", role: "system" })], NOTES);
    expect(messages).toEqual([]);
  });
});

describe("mergeUnsynced", () => {
  it("keeps local messages the server does not have, after the stored ones, once each", () => {
    const remote: ChatMessage[] = [{ role: "user", content: "a", key: "k1" }];
    const local: ChatMessage[] = [
      { role: "user", content: "a", key: "k1" },
      { role: "user", content: "offline text", key: "k2" },
    ];
    expect(mergeUnsynced(remote, local).map((m) => m.key)).toEqual(["k1", "k2"]);
  });

  it("keeps earlier messages the tab loaded before the latest stored page", () => {
    const remote: ChatMessage[] = [{ role: "user", content: "c", key: "k3" }];
    const local: ChatMessage[] = [
      { role: "user", content: "a", key: "k1" },
      { role: "user", content: "b", key: "k2" },
      { role: "user", content: "c", key: "k3" },
    ];
    expect(mergeUnsynced(remote, local).map((m) => m.key)).toEqual(["k1", "k2", "k3"]);
  });
});

describe("mergeUnsynced with no shared key", () => {
  const msg = (n: number): ChatMessage => ({ role: "user", content: `m${n}`, key: `k${n}` });

  it("orders synced older messages, then the stored page, then unsynced ones", () => {
    const local = [...Array.from({ length: 10 }, (_, i) => msg(i)), msg(100)];
    const remote = Array.from({ length: 60 }, (_, i) => msg(i + 10));

    const merged = mergeUnsynced(remote, local, "k9");

    expect(merged.map((m) => m.key)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => `k${i}`),
      ...Array.from({ length: 60 }, (_, i) => `k${i + 10}`),
      "k100",
    ]);
  });

  it("puts every local message after the page when it is not known to be stored", () => {
    const merged = mergeUnsynced([msg(10)], [msg(1), msg(2)]);
    expect(merged.map((m) => m.key)).toEqual(["k10", "k1", "k2"]);
  });
});

describe("sentStates", () => {
  it("says what the server holds for each stored message", () => {
    expect(
      sentStates([
        stored({ key: "a", proposalState: "pending" }),
        stored({ key: "b", proposalState: "unconfirmed", toolState: { saved: true } }),
        stored({ key: "c", proposalState: "cancelled" }),
      ])
    ).toEqual([
      { key: "a", proposal: "pending", saved: false },
      { key: "b", proposal: "unconfirmed", saved: true },
      { key: "c", proposal: null, saved: false },
    ]);
  });
});
