import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createMemoryUndoTokenStore, type UndoTokenStore } from "./gen-undo-store.js";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");

const snapshot = {
  kind: "table_status" as const,
  tableId: "t1",
  previousStatus: "AVAILABLE" as const,
  newStatus: "OCCUPIED" as const,
};

const put = (store: UndoTokenStore, overrides: { expiresAt?: string } = {}) =>
  store.put({
    venueId: "v1",
    userId: "u1",
    createdAt: new Date(NOW).toISOString(),
    expiresAt: overrides.expiresAt ?? new Date(NOW + 60_000).toISOString(),
    snapshot,
  });

describe("createMemoryUndoTokenStore", () => {
  let store: UndoTokenStore;

  beforeEach(() => {
    // prune() reads the real clock on every put(), so the suite freezes time:
    // otherwise `expiresAt: NOW + 60_000` has already passed by the time the
    // test runs, and the expiry path (not maxEntries/LRU) evicts first.
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    store = createMemoryUndoTokenStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("round-trips a put token through get", () => {
    const record = put(store);
    expect(store.get(record.token)).toEqual(record);
  });

  it("rejects a second claimRevert while the first is still in flight", () => {
    const { token } = put(store);

    expect(store.claimRevert(token)).toBe("claimed");
    // A concurrent Undo click must not also claim the same token.
    expect(store.claimRevert(token)).toBe("already-reverted");
  });

  it("reports not-found for an unknown token", () => {
    expect(store.claimRevert("undo_does-not-exist")).toBe("not-found");
  });

  it("keeps a token permanently reverted after completeRevert", () => {
    const { token } = put(store);

    expect(store.claimRevert(token)).toBe("claimed");
    store.completeRevert(token);

    expect(store.get(token)?.reverted).toBe(true);
    expect(store.claimRevert(token)).toBe("already-reverted");
  });

  it("allows a fresh claim after releaseRevert, so a failed upstream call can retry", () => {
    const { token } = put(store);

    expect(store.claimRevert(token)).toBe("claimed");
    store.releaseRevert(token);

    expect(store.get(token)?.reverted).toBe(false);
    expect(store.claimRevert(token)).toBe("claimed");
  });

  it("prunes an expired token on the next put", () => {
    const expired = put(store, { expiresAt: new Date(NOW - 1_000).toISOString() });

    put(store);

    expect(store.get(expired.token)).toBeUndefined();
  });

  it("evicts the oldest token once maxEntries is exceeded", () => {
    const small = createMemoryUndoTokenStore(2);
    const first = put(small);
    put(small);
    put(small);
    // prune() runs at the START of put(), before inserting, so going one
    // over maxEntries doesn't evict until the NEXT put() call.
    put(small);

    expect(small.get(first.token)).toBeUndefined();
  });
});
