import { describe, expect, it, vi } from "vitest";
import { createRemoteSync } from "./remoteSync";
import type { ChatMessage, ChatRemote } from "./types";
import type { PendingEntry } from "./pendingActions";

const ACTION = { actionId: "a1", toolName: "update_hours", toolInput: {} };
const NO_MARKS = { pending: [], unconfirmed: [] };

function fakeRemote(over: Partial<ChatRemote> = {}): ChatRemote {
  return {
    load: vi.fn(async () => null),
    loadEarlier: vi.fn(async () => null),
    create: vi.fn(async () => "r1"),
    putMessage: vi.fn(async () => {}),
    setProposal: vi.fn(async () => {}),
    ...over,
  };
}

const user: ChatMessage = { role: "user", content: "hi", key: "k1" };
const reply: ChatMessage = { role: "assistant", content: "hello", key: "k2" };
const proposed: PendingEntry = { action: ACTION, context: { venueId: "v1" }, at: 1 };

describe("createRemoteSync", () => {
  it("creates the stored conversation once and puts each message under its key", async () => {
    const remote = fakeRemote();
    const onRemoteId = vi.fn();
    const sync = createRemoteSync(remote, undefined, onRemoteId);

    await sync.push({ messages: [user, reply], marks: NO_MARKS, entries: [], saved: new Set() });

    expect(remote.create).toHaveBeenCalledTimes(1);
    expect(onRemoteId).toHaveBeenCalledWith("r1");
    expect(remote.putMessage).toHaveBeenNthCalledWith(1, "r1", "k1", {
      role: "user",
      content: "hi",
    });
    expect(remote.putMessage).toHaveBeenNthCalledWith(2, "r1", "k2", {
      role: "assistant",
      content: "hello",
    });
  });

  it("stores a message pushed twice once", async () => {
    const remote = fakeRemote();
    const sync = createRemoteSync(remote, "r1", vi.fn());
    const input = { messages: [user], marks: NO_MARKS, entries: [], saved: new Set<number>() };

    await sync.push(input);
    await sync.push(input);

    expect(remote.putMessage).toHaveBeenCalledTimes(1);
  });

  it("retries a failed put with the same key on the next push, losing nothing", async () => {
    const putMessage = vi
      .fn<ChatRemote["putMessage"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    const sync = createRemoteSync(fakeRemote({ putMessage }), "r1", vi.fn());
    const input = { messages: [user], marks: NO_MARKS, entries: [], saved: new Set<number>() };

    await sync.push(input);
    await sync.push(input);

    expect(putMessage.mock.calls.map((c) => c[1])).toEqual(["k1", "k1"]);
  });

  it("does not throw when creating the conversation fails", async () => {
    const remote = fakeRemote({ create: vi.fn(async () => Promise.reject(new Error("401"))) });
    const sync = createRemoteSync(remote, undefined, vi.fn());

    await sync.push({ messages: [user], marks: NO_MARKS, entries: [], saved: new Set() });

    expect(remote.putMessage).not.toHaveBeenCalled();
  });

  it("sends a message that has no key nowhere", async () => {
    const remote = fakeRemote();
    const sync = createRemoteSync(remote, "r1", vi.fn());

    await sync.push({
      messages: [{ role: "user", content: "old" }],
      marks: NO_MARKS,
      entries: [],
      saved: new Set(),
    });

    expect(remote.putMessage).not.toHaveBeenCalled();
  });

  it("stores a proposing reply as pending, with the proposal to resume", async () => {
    const remote = fakeRemote();
    const sync = createRemoteSync(remote, "r1", vi.fn());

    await sync.push({
      messages: [user, reply],
      marks: { pending: [1], unconfirmed: [] },
      entries: [proposed],
      saved: new Set(),
    });

    expect(remote.putMessage).toHaveBeenLastCalledWith("r1", "k2", {
      role: "assistant",
      content: "hello",
      proposalState: "pending",
      toolState: { proposals: [{ action: ACTION, context: { venueId: "v1" } }] },
    });
  });

  it("marks the write unconfirmed as soon as it is confirmed, once", async () => {
    const remote = fakeRemote();
    const sync = createRemoteSync(remote, "r1", vi.fn());
    const base = { messages: [user, reply], entries: [proposed], saved: new Set<number>() };

    await sync.push({ ...base, marks: { pending: [1], unconfirmed: [] } });
    await sync.push({ ...base, marks: { pending: [], unconfirmed: [1] } });
    await sync.push({ ...base, marks: { pending: [], unconfirmed: [1] } });

    expect(remote.setProposal).toHaveBeenCalledTimes(1);
    expect(remote.setProposal).toHaveBeenCalledWith("r1", "k2", "unconfirmed");
  });

  it("marks a dropped pending proposal cancelled", async () => {
    const remote = fakeRemote();
    const sync = createRemoteSync(remote, "r1", vi.fn());

    await sync.push({
      messages: [user, reply],
      marks: { pending: [1], unconfirmed: [] },
      entries: [proposed],
      saved: new Set(),
    });
    await sync.push({ messages: [user, reply], marks: NO_MARKS, entries: [], saved: new Set() });

    expect(remote.setProposal).toHaveBeenCalledWith("r1", "k2", "cancelled");
  });

  it("records a reported save on the message, since unconfirmed cannot move on the server", async () => {
    const remote = fakeRemote();
    const sync = createRemoteSync(remote, "r1", vi.fn());
    const base = { messages: [user, reply], entries: [proposed] };

    await sync.push({ ...base, marks: { pending: [1], unconfirmed: [] }, saved: new Set() });
    await sync.push({ ...base, marks: { pending: [], unconfirmed: [1] }, saved: new Set() });
    await sync.push({ messages: [user, reply], entries: [], marks: NO_MARKS, saved: new Set([1]) });

    expect(remote.setProposal).toHaveBeenCalledTimes(1);
    const last = vi.mocked(remote.putMessage).mock.calls.at(-1)!;
    expect(last[1]).toBe("k2");
    expect(last[2].toolState).toMatchObject({ saved: true });
  });

  it("knows what a hydrated conversation already holds", async () => {
    const remote = fakeRemote();
    const sync = createRemoteSync(remote, "r1", vi.fn());
    sync.seed([{ key: "k1", proposal: null, saved: false }]);

    await sync.push({ messages: [user, reply], marks: NO_MARKS, entries: [], saved: new Set() });

    expect(vi.mocked(remote.putMessage).mock.calls.map((c) => c[1])).toEqual(["k2"]);
  });

  it("says whether everything reached the stored copy", async () => {
    const putMessage = vi
      .fn<ChatRemote["putMessage"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    const sync = createRemoteSync(fakeRemote({ putMessage }), "r1", vi.fn());
    const input = { messages: [user], marks: NO_MARKS, entries: [], saved: new Set<number>() };

    expect(await sync.push(input)).toBe(false);
    expect(await sync.push(input)).toBe(true);
  });

  it("remembers the last message the stored copy holds, and tells the tab", async () => {
    const onSynced = vi.fn();
    const sync = createRemoteSync(fakeRemote(), "r1", vi.fn(), { onSynced });

    await sync.push({ messages: [user, reply], marks: NO_MARKS, entries: [], saved: new Set() });

    expect(sync.syncedThrough()).toBe("k2");
    expect(onSynced).toHaveBeenCalledWith("k2");
  });
});
