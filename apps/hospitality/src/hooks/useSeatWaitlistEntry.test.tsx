import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { useSeatWaitlistEntry } from "./useSeatWaitlistEntry.js";

const walkIn = vi.fn();
const refresh = vi.fn();

vi.mock("./useApiClient.js", () => ({ useApiClient: () => ({ reservations: { walkIn } }) }));
vi.mock("./useWaitlist.js", () => ({ useRefreshWaitlist: () => refresh }));

const request = { entryId: "w1", guestName: "Maya", partySize: 4, tableId: "t1", venueId: "v1" };

function problem(status: number, type = "about:blank") {
  return new ApiClientError({ type, title: "Err", status, detail: "nope" });
}

describe("useSeatWaitlistEntry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("seats through walkIn with the waitlist entry id and refreshes", async () => {
    walkIn.mockResolvedValue({ id: "r1" });
    const { result } = renderHook(() => useSeatWaitlistEntry());
    let outcome;
    await act(async () => {
      outcome = await result.current.seat(request);
    });
    expect(walkIn).toHaveBeenCalledWith({
      partySize: 4,
      tableId: "t1",
      venueId: "v1",
      guestName: "Maya",
      waitlistEntryId: "w1",
    });
    expect(outcome).toEqual({ kind: "seated", reservation: { id: "r1" } });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("maps the not-waiting 409 to already-seated and refreshes", async () => {
    walkIn.mockRejectedValue(problem(409, "urn:mbe:problem:waitlist-entry-not-waiting"));
    const { result } = renderHook(() => useSeatWaitlistEntry());
    let outcome;
    await act(async () => {
      outcome = await result.current.seat(request);
    });
    expect(outcome).toMatchObject({ kind: "already-seated" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("maps any other 409 to table-unavailable and refreshes the stale screen (#14731)", async () => {
    walkIn.mockRejectedValue(problem(409));
    const { result } = renderHook(() => useSeatWaitlistEntry());
    let outcome;
    await act(async () => {
      outcome = await result.current.seat(request);
    });
    expect(outcome).toMatchObject({ kind: "table-unavailable" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("maps other errors to failed carrying the error, without refreshing", async () => {
    const err = problem(500);
    walkIn.mockRejectedValue(err);
    const { result } = renderHook(() => useSeatWaitlistEntry());
    let outcome;
    await act(async () => {
      outcome = await result.current.seat(request);
    });
    expect(outcome).toEqual({ kind: "failed", error: err });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("ignores a second seat while the first is in flight", async () => {
    let resolve!: (v: unknown) => void;
    walkIn.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = renderHook(() => useSeatWaitlistEntry());
    let first!: Promise<unknown>;
    let second: unknown;
    await act(async () => {
      first = result.current.seat(request);
      second = await result.current.seat(request);
    });
    expect(walkIn).toHaveBeenCalledTimes(1);
    expect(second).toEqual({ kind: "in-flight" });
    await act(async () => {
      resolve({ id: "r1" });
      await first;
    });
  });
});
