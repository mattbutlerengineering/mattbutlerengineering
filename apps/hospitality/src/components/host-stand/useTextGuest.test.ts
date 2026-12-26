import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { WaitlistEntry } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import { hasUsablePhone, useTextGuest } from "./useTextGuest.js";

/** What the server answers (#12443) when the atomic transition does not happen. */
function conflict(code: "already-notified" | "not-waiting"): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Conflict",
      status: 409,
      detail: "Waitlist entry is no longer waiting",
      code,
    },
    "PUT",
    "/api/v1/waitlist/w1/notify"
  );
}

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

  it("carries notifiedChannel when returned by the server (#13793)", async () => {
    h.mutateAsync.mockResolvedValue(entry({ status: "notified", notifiedChannel: "email" }));
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry())).toEqual({ kind: "sent", channel: "email" });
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

  it("reports already-texted when another host's notify won the race (#12443)", async () => {
    h.mutateAsync.mockRejectedValue(conflict("already-notified"));
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry())).toEqual({ kind: "already-texted" });
  });

  it("reports gone when the entry stopped waiting meanwhile (#12443)", async () => {
    h.mutateAsync.mockRejectedValue(conflict("not-waiting"));
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry())).toEqual({ kind: "gone" });
  });

  it("fails retryably on a network error and never echoes the phone", async () => {
    h.mutateAsync.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useTextGuest());
    const outcome = await result.current.text(entry());
    expect(outcome.kind).toBe("failed");
    expect(JSON.stringify(outcome)).not.toContain("5551234567");
  });

  it("reports sms-not-configured with an honest message on 503 (#12989)", async () => {
    h.mutateAsync.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Service Unavailable",
          status: 503,
          detail:
            "SMS notifications are not configured for this environment; the guest was not texted.",
          code: "sms-not-configured",
        },
        "PUT",
        "/api/v1/waitlist/w1/notify"
      )
    );
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry())).toEqual({
      kind: "failed",
      reason: "sms-not-configured",
      detail: "Not delivered — call the guest. Messaging is not set up right now.",
    });
  });

  it("reports sms-delivery-failed with an honest message on 502 (#12989)", async () => {
    h.mutateAsync.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Bad Gateway",
          status: 502,
          detail: "Could not deliver the table-ready SMS; the guest was not texted.",
          code: "sms-delivery-failed",
        },
        "PUT",
        "/api/v1/waitlist/w1/notify"
      )
    );
    const { result } = renderHook(() => useTextGuest());
    expect(await result.current.text(entry())).toEqual({
      kind: "failed",
      reason: "sms-delivery-failed",
      detail: "Not delivered — call the guest. The message could not be sent.",
    });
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
