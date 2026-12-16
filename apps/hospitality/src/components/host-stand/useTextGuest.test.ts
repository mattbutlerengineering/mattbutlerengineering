import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { WaitlistEntry } from "@mbe/types";
import { hasUsablePhone, useTextGuest } from "./useTextGuest.js";

const h = vi.hoisted(() => ({ mutateAsync: vi.fn() }));

vi.mock("../../hooks/useWaitlist.js", () => ({
  useNotifyWaitlistEntry: () => ({ mutateAsync: h.mutateAsync }),
}));

function entry(over: Partial<WaitlistEntry> = {}): WaitlistEntry {
  return {
    id: "w1",
    guestName: "Maya",
    guestPhone: "5551234567",
    status: "waiting",
    ...over,
  } as WaitlistEntry;
}

beforeEach(() => {
  h.mutateAsync.mockReset();
});

describe("hasUsablePhone", () => {
  it("needs at least 7 digits, ignoring formatting", () => {
    expect(hasUsablePhone("+1 (555) 123-4567")).toBe(true);
    expect(hasUsablePhone("123456")).toBe(false);
    expect(hasUsablePhone("")).toBe(false);
  });
});

describe("useTextGuest", () => {
  it("is sent when the server moved the entry to notified", async () => {
    h.mutateAsync.mockResolvedValue(entry({ status: "notified" }));
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry())).toEqual({ kind: "sent" });
    expect(h.mutateAsync).toHaveBeenCalledWith("w1");
  });

  it("sends nothing for an entry that is already notified", async () => {
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry({ status: "notified" }))).toEqual({
      kind: "already-texted",
    });
    expect(h.mutateAsync).not.toHaveBeenCalled();
  });

  it("sends nothing for an entry that is no longer waiting", async () => {
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry({ status: "seated" }))).toEqual({ kind: "gone" });
    expect(h.mutateAsync).not.toHaveBeenCalled();
  });

  it("reports gone when the server says the entry left the list meanwhile", async () => {
    h.mutateAsync.mockResolvedValue(entry({ status: "cancelled" }));
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry())).toEqual({ kind: "gone" });
  });

  it("does not claim a text went out when the entry is still waiting", async () => {
    h.mutateAsync.mockResolvedValue(entry({ status: "waiting" }));
    const { result } = renderHook(() => useTextGuest());
    expect((await result.current.text(entry())).kind).toBe("failed");
  });

  it("fails retryably on a network error and never echoes the phone", async () => {
    h.mutateAsync.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useTextGuest());
    const outcome = await result.current.text(entry());
    expect(outcome.kind).toBe("failed");
    expect(JSON.stringify(outcome)).not.toContain("5551234567");
  });

  it("ignores a second request while one is in flight", async () => {
    let resolve: (value: WaitlistEntry) => void = () => {};
    h.mutateAsync.mockImplementation(
      () =>
        new Promise<WaitlistEntry>((r) => {
          resolve = r;
        })
    );
    const { result } = renderHook(() => useTextGuest());
    const first = result.current.text(entry());
    const second = await result.current.text(entry());
    expect(second).toEqual({ kind: "in-flight" });
    resolve(entry({ status: "notified" }));
    expect(await first).toEqual({ kind: "sent" });
    expect(h.mutateAsync).toHaveBeenCalledTimes(1);
  });
});
