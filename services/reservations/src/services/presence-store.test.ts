import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { SseEvent } from "@mbe/types";
import {
  createInMemoryPresenceStore,
  createPresenceBroadcaster,
  PRESENCE_PALETTE_SIZE,
  PRESENCE_TTL_MS,
  type PresenceStore,
} from "./presence-store.js";

const alice = { userId: "u-alice", name: "Alice" };
const bob = { userId: "u-bob", name: null };
const table1 = { kind: "table", id: "t-1" } as const;

describe("InMemoryPresenceStore", () => {
  let store: PresenceStore;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T18:00:00.000Z"));
    store = createInMemoryPresenceStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("a heartbeat with no focus and no action is viewing with focus null", () => {
    const changed = store.upsert("v1", { ...alice, focus: null, action: "viewing" });

    expect(changed).toBe(true);
    expect(store.snapshot("v1")).toEqual([
      { userId: "u-alice", name: "Alice", colorIndex: 0, focus: null, action: "viewing" },
    ]);
  });

  it("a second user's heartbeat produces a snapshot containing both", () => {
    store.upsert("v1", { ...alice, focus: null, action: "viewing" });
    store.upsert("v1", { ...bob, focus: table1, action: "seating" });

    const users = store.snapshot("v1");
    expect(users.map((u) => u.userId)).toEqual(["u-alice", "u-bob"]);
    expect(users[1]).toEqual({
      userId: "u-bob",
      name: null,
      colorIndex: 1,
      focus: table1,
      action: "seating",
    });
  });

  it("an identical heartbeat refreshes the TTL but reports no change", () => {
    store.upsert("v1", { ...alice, focus: table1, action: "viewing" });
    const again = store.upsert("v1", { ...alice, focus: table1, action: "viewing" });

    expect(again).toBe(false);
  });

  it("a focus change or action change reports a change", () => {
    store.upsert("v1", { ...alice, focus: table1, action: "viewing" });

    expect(
      store.upsert("v1", { ...alice, focus: { kind: "table", id: "t-2" }, action: "viewing" })
    ).toBe(true);
    expect(
      store.upsert("v1", { ...alice, focus: { kind: "table", id: "t-2" }, action: "seating" })
    ).toBe(true);
  });

  it("colorIndex follows first appearance modulo the palette size and stays stable", () => {
    for (let i = 0; i < PRESENCE_PALETTE_SIZE + 1; i += 1) {
      store.upsert("v1", { userId: `u${i}`, name: null, focus: null, action: "viewing" });
    }
    store.upsert("v1", { userId: "u0", name: null, focus: table1, action: "viewing" });

    const byId = Object.fromEntries(store.snapshot("v1").map((u) => [u.userId, u.colorIndex]));
    expect(byId["u0"]).toBe(0);
    expect(byId[`u${PRESENCE_PALETTE_SIZE}`]).toBe(0);
    expect(byId["u5"]).toBe(5);
  });

  it("keeps the same user in two venues as separate entries", () => {
    store.upsert("vA", { ...alice, focus: table1, action: "viewing" });
    store.upsert("vB", { ...alice, focus: null, action: "viewing" });

    expect(store.snapshot("vA")[0]?.focus).toEqual(table1);
    expect(store.snapshot("vB")[0]?.focus).toBeNull();
  });

  it("expire removes stale users and reports only the venues that changed", () => {
    store.upsert("vA", { ...alice, focus: null, action: "viewing" });
    vi.advanceTimersByTime(PRESENCE_TTL_MS - 1000);
    store.upsert("vB", { ...alice, focus: null, action: "viewing" });
    vi.advanceTimersByTime(1000);

    expect(store.expire()).toEqual(["vA"]);
    expect(store.snapshot("vA")).toEqual([]);
    expect(store.snapshot("vB")).toHaveLength(1);
  });

  it("expiry in venue A leaves venue B's snapshot untouched", () => {
    store.upsert("vA", { ...alice, focus: null, action: "viewing" });
    vi.advanceTimersByTime(PRESENCE_TTL_MS - 1000);
    store.upsert("vB", { ...alice, focus: table1, action: "viewing" });
    const before = store.snapshot("vB");
    vi.advanceTimersByTime(1000);
    store.expire();

    expect(store.snapshot("vB")).toEqual(before);
  });

  it("drops the venue when its last user expires, so a later sweep reports nothing", () => {
    store.upsert("v1", { ...alice, focus: null, action: "viewing" });
    vi.advanceTimersByTime(PRESENCE_TTL_MS);

    expect(store.expire()).toEqual(["v1"]);
    expect(store.expire()).toEqual([]);
  });

  it("a late heartbeat after expiry re-adds the user", () => {
    store.upsert("v1", { ...alice, focus: null, action: "viewing" });
    vi.advanceTimersByTime(PRESENCE_TTL_MS);
    store.expire();

    expect(store.upsert("v1", { ...alice, focus: null, action: "viewing" })).toBe(true);
    expect(store.snapshot("v1")).toHaveLength(1);
  });
});

describe("createPresenceBroadcaster", () => {
  let emitted: Array<{ venueId: string; event: SseEvent<"presence:changed"> }>;
  let store: PresenceStore;

  const build = () =>
    createPresenceBroadcaster({
      store,
      emit: (event) => emitted.push({ venueId: event.venueId, event }),
      debounceMs: 250,
      sweepIntervalMs: 5000,
    });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T18:00:00.000Z"));
    emitted = [];
    store = createInMemoryPresenceStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits a snapshot after the debounce window", () => {
    const broadcaster = build();
    broadcaster.heartbeat("v1", { ...alice, focus: null, action: "viewing" });

    expect(emitted).toHaveLength(0);
    vi.advanceTimersByTime(250);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.event.type).toBe("presence:changed");
    expect(emitted[0]?.event.data.users).toHaveLength(1);
    broadcaster.stop();
  });

  it("the same heartbeat delivered twice back to back emits one snapshot", () => {
    const broadcaster = build();
    broadcaster.heartbeat("v1", { ...alice, focus: table1, action: "viewing" });
    broadcaster.heartbeat("v1", { ...alice, focus: table1, action: "viewing" });
    vi.advanceTimersByTime(1000);

    expect(emitted).toHaveLength(1);
    broadcaster.stop();
  });

  it("a TTL-only refresh emits nothing", () => {
    const broadcaster = build();
    broadcaster.heartbeat("v1", { ...alice, focus: table1, action: "viewing" });
    vi.advanceTimersByTime(250);
    emitted.length = 0;

    broadcaster.heartbeat("v1", { ...alice, focus: table1, action: "viewing" });
    vi.advanceTimersByTime(1000);

    expect(emitted).toHaveLength(0);
    broadcaster.stop();
  });

  it("two users focusing the same table within the window yield one snapshot listing both", () => {
    const broadcaster = build();
    broadcaster.heartbeat("v1", { ...alice, focus: table1, action: "viewing" });
    broadcaster.heartbeat("v1", { ...bob, focus: table1, action: "viewing" });
    vi.advanceTimersByTime(250);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.event.data.users.map((u) => u.userId)).toEqual(["u-alice", "u-bob"]);
    broadcaster.stop();
  });

  it("emits a snapshot without the user exactly once after the TTL", () => {
    const broadcaster = build();
    broadcaster.start();
    broadcaster.heartbeat("v1", { ...alice, focus: null, action: "viewing" });
    vi.advanceTimersByTime(250);
    emitted.length = 0;

    vi.advanceTimersByTime(PRESENCE_TTL_MS + 10_000);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.event.data.users).toEqual([]);
    broadcaster.stop();
  });

  it("emits only to the venue that changed", () => {
    const broadcaster = build();
    broadcaster.heartbeat("vA", { ...alice, focus: null, action: "viewing" });
    vi.advanceTimersByTime(250);

    expect(emitted.map((e) => e.venueId)).toEqual(["vA"]);
    broadcaster.stop();
  });

  it("stop cancels the sweep and any pending emission", () => {
    const broadcaster = build();
    broadcaster.start();
    broadcaster.heartbeat("v1", { ...alice, focus: null, action: "viewing" });
    broadcaster.stop();
    vi.advanceTimersByTime(PRESENCE_TTL_MS * 2);

    expect(emitted).toHaveLength(0);
  });
});
