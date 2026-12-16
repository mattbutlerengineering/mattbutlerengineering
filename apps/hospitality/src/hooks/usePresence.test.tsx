import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { PresenceMarker } from "@mbe/types";
import { usePresence, PRESENCE_HEARTBEAT_MS, PRESENCE_TTL_MS } from "./usePresence.js";

const h = vi.hoisted(() => ({
  presence: vi.fn(),
  listener: { current: null as ((event: unknown) => void) | null },
  connected: { current: true },
}));

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ events: { presence: h.presence } }),
}));
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ user: { id: "me" } }),
}));
vi.mock("./useSSESync.js", () => ({
  useSSEStatus: () => ({ isConnected: h.connected.current, error: null }),
  useSSEEventListener: (listener: (event: unknown) => void) => {
    h.listener.current = listener;
  },
}));

const marker = (
  userId: string,
  tableId: string | null,
  action: PresenceMarker["action"] = "viewing",
  name: string | null = userId
): PresenceMarker => ({
  userId,
  name,
  colorIndex: 0,
  focus: tableId ? { kind: "table", id: tableId } : null,
  action,
});

const snapshot = (
  users: PresenceMarker[],
  timestamp = "2026-12-15T18:00:00.000Z",
  venueId = "v1"
) => ({
  type: "presence:changed",
  venueId,
  timestamp,
  frameVenueId: venueId,
  frameTimestamp: timestamp,
  data: { users },
});

// What useSSESync really delivers: venueId/timestamp are stamped by the client (the active
// venue, receipt time); the server frame's own values ride along as frame* fields.
const stamped = (
  event: ReturnType<typeof snapshot>,
  receipt: { venueId: string; timestamp: string }
) => ({ ...event, ...receipt });

const deliver = (event: unknown) => act(() => h.listener.current?.(event));
const setVisibility = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  h.presence.mockReset();
  h.presence.mockResolvedValue(undefined);
  h.connected.current = true;
  h.listener.current = null;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("usePresence reading snapshots", () => {
  it("groups coworkers by table focus id", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver(snapshot([marker("a", "t12"), marker("b", "t12"), marker("c", "t3")]));
    expect(result.current.presence.get("t12")?.map((m) => m.userId)).toEqual(["a", "b"]);
    expect(result.current.presence.get("t3")?.map((m) => m.userId)).toEqual(["c"]);
    expect(result.current.presence.size).toBe(2);
  });

  it("drops the caller's own marker", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver(snapshot([marker("me", "t12"), marker("a", "t3")]));
    expect(result.current.presence.has("t12")).toBe(false);
    expect(result.current.presence.has("t3")).toBe(true);
  });

  it("ignores a snapshot for another venue", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver(snapshot([marker("a", "t12")], undefined, "other"));
    expect(result.current.presence.size).toBe(0);
  });

  it("ignores a frame tagged with another venue even though useSSESync stamps the active venue", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver(
      stamped(snapshot([marker("a", "t12")], undefined, "other"), {
        venueId: "v1",
        timestamp: "2026-12-15T18:00:00.000Z",
      })
    );
    expect(result.current.presence.size).toBe(0);
  });

  it("orders two snapshots stamped in the same millisecond by the server timestamp", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    const receipt = { venueId: "v1", timestamp: "2026-12-15T18:00:09.000Z" };
    deliver(stamped(snapshot([marker("a", "t3")], "2026-12-15T18:00:01.000Z"), receipt));
    deliver(stamped(snapshot([marker("a", "t12")], "2026-12-15T18:00:02.000Z"), receipt));
    expect(result.current.presence.has("t12")).toBe(true);
    expect(result.current.presence.has("t3")).toBe(false);
  });

  it("ignores a snapshot with no frame venueId or timestamp (fail closed)", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver({
      type: "presence:changed",
      venueId: "v1",
      timestamp: "2026-12-15T18:00:00.000Z",
      data: { users: [marker("a", "t12")] },
    });
    expect(result.current.presence.size).toBe(0);
  });

  it("ignores an older snapshot arriving after a newer one", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver(snapshot([marker("a", "t3")], "2026-12-15T18:00:05.000Z"));
    deliver(snapshot([marker("a", "t12")], "2026-12-15T18:00:01.000Z"));
    expect(result.current.presence.has("t3")).toBe(true);
    expect(result.current.presence.has("t12")).toBe(false);
  });

  it("clears presence when the venue switches", () => {
    const { result, rerender } = renderHook(({ venueId }) => usePresence({ venueId }), {
      initialProps: { venueId: "v1" },
    });
    deliver(snapshot([marker("a", "t12")]));
    expect(result.current.presence.size).toBe(1);
    rerender({ venueId: "v2" });
    expect(result.current.presence.size).toBe(0);
  });

  it("clears rings while SSE is down", () => {
    const { result, rerender } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver(snapshot([marker("a", "t12")]));
    h.connected.current = false;
    rerender();
    expect(result.current.presence.size).toBe(0);
  });

  it("drops every marker after the TTL with no new snapshot", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    deliver(snapshot([marker("a", "t12")]));
    expect(result.current.presence.size).toBe(1);
    act(() => {
      vi.advanceTimersByTime(PRESENCE_TTL_MS + 1);
    });
    expect(result.current.presence.size).toBe(0);
  });
});

describe("usePresence notices", () => {
  it("calls onSeating once when a coworker starts seating, not again for a replay", () => {
    const onSeating = vi.fn();
    renderHook(() => usePresence({ venueId: "v1", onSeating }));
    const event = snapshot([marker("a", "t12", "seating", "Maya")]);
    deliver(event);
    deliver(event);
    deliver(snapshot([marker("a", "t12", "seating", "Maya")], "2026-12-15T18:00:09.000Z"));
    expect(onSeating).toHaveBeenCalledTimes(1);
    expect(onSeating).toHaveBeenCalledWith(expect.objectContaining({ userId: "a" }), "t12");
  });

  it("does not announce the caller's own seating", () => {
    const onSeating = vi.fn();
    renderHook(() => usePresence({ venueId: "v1", onSeating }));
    deliver(snapshot([marker("me", "t12", "seating")]));
    expect(onSeating).not.toHaveBeenCalled();
  });
});

describe("usePresence heartbeat", () => {
  it("sends one on mount and then every interval", () => {
    renderHook(() => usePresence({ venueId: "v1" }));
    expect(h.presence).toHaveBeenCalledTimes(1);
    expect(h.presence).toHaveBeenLastCalledWith({ venueId: "v1", focus: null, action: "viewing" });
    act(() => {
      vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS);
    });
    expect(h.presence).toHaveBeenCalledTimes(2);
  });

  it("sends immediately on setFocus with the new focus and action", () => {
    const { result } = renderHook(() => usePresence({ venueId: "v1" }));
    act(() => result.current.setFocus({ kind: "table", id: "t12" }, "seating"));
    expect(h.presence).toHaveBeenLastCalledWith({
      venueId: "v1",
      focus: { kind: "table", id: "t12" },
      action: "seating",
    });
  });

  it("sends no heartbeat while the tab is hidden and one immediately when visible again", () => {
    renderHook(() => usePresence({ venueId: "v1" }));
    h.presence.mockClear();
    act(() => setVisibility(true));
    act(() => {
      vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS * 3);
    });
    expect(h.presence).not.toHaveBeenCalled();
    act(() => setVisibility(false));
    expect(h.presence).toHaveBeenCalledTimes(1);
  });

  it("pauses heartbeats while SSE is down", () => {
    h.connected.current = false;
    renderHook(() => usePresence({ venueId: "v1" }));
    act(() => {
      vi.advanceTimersByTime(PRESENCE_HEARTBEAT_MS * 2);
    });
    expect(h.presence).not.toHaveBeenCalled();
  });

  it("sends a final viewing-no-focus heartbeat on unmount", () => {
    const { result, unmount } = renderHook(() => usePresence({ venueId: "v1" }));
    act(() => result.current.setFocus({ kind: "table", id: "t12" }, "seating"));
    unmount();
    expect(h.presence).toHaveBeenLastCalledWith({ venueId: "v1", focus: null, action: "viewing" });
  });

  it("restarts the heartbeat for the new venue and leaves the old one", () => {
    const { rerender } = renderHook(({ venueId }) => usePresence({ venueId }), {
      initialProps: { venueId: "v1" },
    });
    h.presence.mockClear();
    rerender({ venueId: "v2" });
    const venues = h.presence.mock.calls.map(([body]) => (body as { venueId: string }).venueId);
    expect(venues).toEqual(["v1", "v2"]);
  });
});
