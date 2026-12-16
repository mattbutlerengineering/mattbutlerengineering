import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  InMemoryPresenceStore,
  PresenceBroadcaster,
  PRESENCE_COLOR_PALETTE_SIZE,
  PRESENCE_TTL_MS,
  PRESENCE_DEBOUNCE_MS,
} from "./presence-store.js";

const table = (id: string) => ({ kind: "table" as const, id });

describe("InMemoryPresenceStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T18:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults a bare heartbeat to viewing with no focus", () => {
    const store = new InMemoryPresenceStore();
    const result = store.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    expect(result.changed).toBe(true);
    expect(store.snapshot("v1")).toEqual([
      { userId: "u1", name: "Ana", colorIndex: 0, focus: null, action: "viewing" },
    ]);
  });

  it("lists both users once a second user heartbeats", () => {
    const store = new InMemoryPresenceStore();
    store.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    store.heartbeat("v1", { userId: "u2", name: null }, { focus: table("t1") });
    const users = store.snapshot("v1");
    expect(users.map((u) => u.userId)).toEqual(["u1", "u2"]);
    expect(users[1]).toEqual({
      userId: "u2",
      name: null,
      colorIndex: 1,
      focus: table("t1"),
      action: "viewing",
    });
  });

  it("reports a TTL-only refresh as unchanged", () => {
    const store = new InMemoryPresenceStore();
    store.heartbeat("v1", { userId: "u1", name: "Ana" }, { focus: table("t1") });
    const again = store.heartbeat("v1", { userId: "u1", name: "Ana" }, { focus: table("t1") });
    expect(again.changed).toBe(false);
  });

  it("reports focus and action changes", () => {
    const store = new InMemoryPresenceStore();
    store.heartbeat("v1", { userId: "u1", name: "Ana" }, { focus: table("t1") });
    expect(
      store.heartbeat("v1", { userId: "u1", name: "Ana" }, { focus: table("t2") }).changed
    ).toBe(true);
    expect(
      store.heartbeat(
        "v1",
        { userId: "u1", name: "Ana" },
        { focus: table("t2"), action: "seating" }
      ).changed
    ).toBe(true);
  });

  it("keeps colorIndex stable per user and wraps at the palette size", () => {
    const store = new InMemoryPresenceStore();
    for (let i = 0; i < PRESENCE_COLOR_PALETTE_SIZE + 1; i += 1) {
      store.heartbeat("v1", { userId: `u${i}`, name: null }, {});
    }
    const users = store.snapshot("v1");
    expect(users[0]?.colorIndex).toBe(0);
    expect(users[PRESENCE_COLOR_PALETTE_SIZE]?.colorIndex).toBe(0);
    store.heartbeat("v1", { userId: "u2", name: null }, { focus: table("t1") });
    expect(store.snapshot("v1")[2]?.colorIndex).toBe(2);
  });

  it("keeps the same user in two venues as separate entries", () => {
    const store = new InMemoryPresenceStore();
    store.heartbeat("vA", { userId: "u1", name: "Ana" }, {});
    store.heartbeat("vB", { userId: "u1", name: "Ana" }, {});
    store.leave("vA", "u1");
    expect(store.snapshot("vA")).toEqual([]);
    expect(store.snapshot("vB")).toHaveLength(1);
  });

  it("expires silent users once, returns their venues, and deletes empty venues", () => {
    const store = new InMemoryPresenceStore();
    store.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_TTL_MS + 1);
    expect(store.sweep()).toEqual(["v1"]);
    expect(store.snapshot("v1")).toEqual([]);
    expect(store.venueCount()).toBe(0);
    expect(store.sweep()).toEqual([]);
  });

  it("re-adds a user whose late heartbeat arrives after expiry", () => {
    const store = new InMemoryPresenceStore();
    store.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_TTL_MS + 1);
    store.sweep();
    expect(store.heartbeat("v1", { userId: "u1", name: "Ana" }, {}).changed).toBe(true);
    expect(store.snapshot("v1")).toHaveLength(1);
  });

  it("does not expire a user whose heartbeats keep arriving", () => {
    const store = new InMemoryPresenceStore();
    store.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_TTL_MS - 1000);
    store.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_TTL_MS - 1000);
    expect(store.sweep()).toEqual([]);
  });
});

describe("PresenceBroadcaster", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits one snapshot for a burst of changes inside the debounce window", () => {
    const store = new InMemoryPresenceStore();
    const emit = vi.fn();
    const broadcaster = new PresenceBroadcaster(store, emit);
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, { focus: table("t1") });
    broadcaster.heartbeat("v1", { userId: "u2", name: "Bo" }, { focus: table("t1") });
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PRESENCE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledTimes(1);
    const [venueId, data] = emit.mock.calls[0] as [string, { users: unknown[] }];
    expect(venueId).toBe("v1");
    expect(data.users).toHaveLength(2);
  });

  it("emits nothing for a duplicate heartbeat after the first snapshot", () => {
    const store = new InMemoryPresenceStore();
    const emit = vi.fn();
    const broadcaster = new PresenceBroadcaster(store, emit);
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_DEBOUNCE_MS);
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_DEBOUNCE_MS * 4);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("emits exactly one snapshot without the user after expiry, and none on later sweeps", () => {
    const store = new InMemoryPresenceStore();
    const emit = vi.fn();
    const broadcaster = new PresenceBroadcaster(store, emit);
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_DEBOUNCE_MS);
    emit.mockClear();
    vi.advanceTimersByTime(PRESENCE_TTL_MS + 1);
    broadcaster.sweep();
    vi.advanceTimersByTime(PRESENCE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0]?.[1]).toEqual({ users: [] });
    broadcaster.sweep();
    vi.advanceTimersByTime(PRESENCE_DEBOUNCE_MS);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("stop() cancels pending emissions and the sweep interval", () => {
    const store = new InMemoryPresenceStore();
    const emit = vi.fn();
    const broadcaster = new PresenceBroadcaster(store, emit);
    broadcaster.start();
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    broadcaster.stop();
    vi.advanceTimersByTime(PRESENCE_TTL_MS * 3);
    expect(emit).not.toHaveBeenCalled();
  });

  it("sweeps on its own interval once started", () => {
    const store = new InMemoryPresenceStore();
    const emit = vi.fn();
    const broadcaster = new PresenceBroadcaster(store, emit);
    broadcaster.start();
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_TTL_MS * 2);
    expect(emit).toHaveBeenCalledTimes(3);
    expect(emit.mock.calls[1]?.[1]).toEqual({
      users: [{ userId: "u1", name: "Ana", colorIndex: 0, focus: null, action: "viewing" }],
    });
    expect(emit.mock.calls[2]?.[1]).toEqual({ users: [] });
    broadcaster.stop();
  });

  it("rebroadcasts a quiet room before the client's TTL would drop it", () => {
    const store = new InMemoryPresenceStore();
    const emit = vi.fn();
    const broadcaster = new PresenceBroadcaster(store, emit);
    broadcaster.start();
    broadcaster.heartbeat("v1", { userId: "u1", name: "Ana" }, {});
    vi.advanceTimersByTime(PRESENCE_DEBOUNCE_MS);
    emit.mockClear();

    // No further heartbeat (a quiet room) — a rebroadcast must still land before TTL.
    vi.advanceTimersByTime(PRESENCE_TTL_MS - 1000);
    expect(emit).toHaveBeenCalled();
    const [, data] = emit.mock.calls.at(-1) as [string, { users: unknown[] }];
    expect(data.users).toHaveLength(1);
    broadcaster.stop();
  });
});
