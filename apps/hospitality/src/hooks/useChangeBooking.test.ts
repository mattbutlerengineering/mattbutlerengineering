import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { useChangeBooking } from "./useChangeBooking.js";

/* ── Mocks ──────────────────────────────────────────── */

const mockCreateForVenue = vi.fn();
const mockReleaseForVenue = vi.fn();
const mockGetSessionId = vi.fn();
const mockModifyManaged = vi.fn();
const mockUseClient = vi.fn();

vi.mock("@mbe/sentry/react", () => ({ reportApiError: vi.fn() }));
vi.mock("./usePublicApiClient.js", () => ({
  usePublicApiClient: (options: unknown) => mockUseClient(options),
}));

const api = {
  holds: {
    createForVenue: mockCreateForVenue,
    releaseForVenue: mockReleaseForVenue,
    getSessionId: mockGetSessionId,
  },
  reservations: { modifyManaged: mockModifyManaged },
};

const slotA = { date: "2026-06-16", startTime: "19:00", endTime: "21:00", partySize: 4 };
const slotB = { date: "2026-06-16", startTime: "20:00", endTime: "22:00", partySize: 4 };

function holdFor(id: string) {
  return { hold: { id }, sessionId: "sess_1" };
}

function problem(status: number, code: string) {
  return new ApiClientError({
    type: "about:blank",
    title: "Err",
    status,
    detail: "nope",
    code,
  });
}

function setup() {
  return renderHook(() => useChangeBooking({ token: "tok", venueSlug: "oak" }));
}

describe("useChangeBooking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSessionId.mockReturnValue("sess_1");
    mockReleaseForVenue.mockResolvedValue(undefined);
    mockModifyManaged.mockResolvedValue({ id: "res_1" });
    mockUseClient.mockReturnValue(api);
  });

  it("holds with the booking's own manage link, so that booking is not in the way (#14304)", () => {
    setup();
    expect(mockUseClient).toHaveBeenCalledWith({ manageToken: "tok" });
  });

  it("selectSlot creates a hold for the venue with date, start time and party size", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    const { result } = setup();

    await act(() => result.current.selectSlot(slotA));

    expect(mockCreateForVenue).toHaveBeenCalledWith("oak", {
      date: slotA.date,
      startTime: slotA.startTime,
      partySize: 4,
    });
    expect(result.current.status).toBe("held");
  });

  it("selecting a second slot releases the first hold before creating the next", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1")).mockResolvedValueOnce(holdFor("h2"));
    const { result } = setup();

    await act(() => result.current.selectSlot(slotA));
    await act(() => result.current.selectSlot(slotB));

    expect(mockReleaseForVenue).toHaveBeenCalledWith("oak", "h1");
    expect(mockReleaseForVenue.mock.invocationCallOrder[0]).toBeLessThan(
      mockCreateForVenue.mock.invocationCallOrder[1]!
    );
  });

  it("confirm modifies the reservation with the active hold and session", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    const { result } = setup();
    await act(() => result.current.selectSlot(slotA));

    await act(() => result.current.confirm());

    expect(mockModifyManaged).toHaveBeenCalledWith("tok", slotA, {
      holdId: "h1",
      sessionId: "sess_1",
    });
    expect(result.current.status).toBe("done");
    expect(result.current.error).toBeNull();
  });

  it("a 409 from confirm surfaces SLOT_UNAVAILABLE without throwing", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    mockModifyManaged.mockRejectedValueOnce(problem(409, "SLOT_UNAVAILABLE"));
    const { result } = setup();
    await act(() => result.current.selectSlot(slotA));

    await act(() => result.current.confirm());

    expect(result.current.error).toBe("SLOT_UNAVAILABLE");
    expect(result.current.status).toBe("error");
  });

  it("a 410 from confirm surfaces HOLD_EXPIRED", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    mockModifyManaged.mockRejectedValueOnce(problem(410, "HOLD_EXPIRED"));
    const { result } = setup();
    await act(() => result.current.selectSlot(slotA));

    await act(() => result.current.confirm());

    expect(result.current.error).toBe("HOLD_EXPIRED");
  });

  it("surfaces the problem code when creating a hold fails", async () => {
    mockCreateForVenue.mockRejectedValueOnce(problem(409, "SLOT_UNAVAILABLE"));
    const { result } = setup();

    await act(() => result.current.selectSlot(slotA));

    expect(result.current.error).toBe("SLOT_UNAVAILABLE");
  });

  it("abandon releases the active hold", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    const { result } = setup();
    await act(() => result.current.selectSlot(slotA));

    await act(() => result.current.abandon());

    expect(mockReleaseForVenue).toHaveBeenCalledWith("oak", "h1");
    expect(result.current.status).toBe("idle");
  });

  it("unmount releases the active hold", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    const { result, unmount } = setup();
    await act(() => result.current.selectSlot(slotA));

    unmount();

    expect(mockReleaseForVenue).toHaveBeenCalledWith("oak", "h1");
  });

  it("does not release after a successful confirm (the hold was consumed)", async () => {
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    const { result, unmount } = setup();
    await act(() => result.current.selectSlot(slotA));
    await act(() => result.current.confirm());

    unmount();

    expect(mockReleaseForVenue).not.toHaveBeenCalled();
  });

  it("ignores a stale selectSlot resolution and releases its late hold when a newer slot already succeeded", async () => {
    let resolveA!: (value: { hold: { id: string }; sessionId: string }) => void;
    const pendingA = new Promise<{ hold: { id: string }; sessionId: string }>((resolve) => {
      resolveA = resolve;
    });
    mockCreateForVenue.mockReturnValueOnce(pendingA).mockResolvedValueOnce(holdFor("h2"));
    const { result } = setup();

    let selectAPromise!: Promise<void>;
    await act(async () => {
      selectAPromise = result.current.selectSlot(slotA);
      await Promise.resolve();
    });
    expect(mockCreateForVenue).toHaveBeenCalledTimes(1);
    await act(() => result.current.selectSlot(slotB));
    expect(result.current.status).toBe("held");

    await act(async () => {
      resolveA(holdFor("h1"));
      await selectAPromise;
    });

    expect(mockReleaseForVenue).toHaveBeenCalledWith("oak", "h1");
    expect(result.current.status).toBe("held");

    await act(() => result.current.confirm());
    expect(mockModifyManaged).toHaveBeenCalledWith("tok", slotB, {
      holdId: "h2",
      sessionId: "sess_1",
    });
  });

  it("ignores a stale selectSlot rejection after a newer slot succeeded", async () => {
    let rejectA!: (reason: unknown) => void;
    const pendingA = new Promise<{ hold: { id: string }; sessionId: string }>((_, reject) => {
      rejectA = reject;
    });
    mockCreateForVenue.mockReturnValueOnce(pendingA).mockResolvedValueOnce(holdFor("h2"));
    const { result } = setup();

    let selectAPromise!: Promise<void>;
    await act(async () => {
      selectAPromise = result.current.selectSlot(slotA);
      await Promise.resolve();
    });
    expect(mockCreateForVenue).toHaveBeenCalledTimes(1);
    await act(() => result.current.selectSlot(slotB));

    await act(async () => {
      rejectA(problem(409, "SLOT_UNAVAILABLE"));
      await selectAPromise;
    });

    expect(result.current.status).toBe("held");
    expect(result.current.error).toBeNull();
  });

  it("releases a late-resolving hold and stays idle when abandon runs mid-request", async () => {
    let resolveA!: (value: { hold: { id: string }; sessionId: string }) => void;
    const pendingA = new Promise<{ hold: { id: string }; sessionId: string }>((resolve) => {
      resolveA = resolve;
    });
    mockCreateForVenue.mockReturnValueOnce(pendingA);
    const { result } = setup();

    let selectAPromise!: Promise<void>;
    await act(async () => {
      selectAPromise = result.current.selectSlot(slotA);
      await Promise.resolve();
    });
    expect(mockCreateForVenue).toHaveBeenCalledTimes(1);
    await act(() => result.current.abandon());

    await act(async () => {
      resolveA(holdFor("h1"));
      await selectAPromise;
    });

    expect(mockReleaseForVenue).toHaveBeenCalledWith("oak", "h1");
    expect(result.current.status).toBe("idle");
  });

  it("releases a late-resolving hold when unmounted mid-request", async () => {
    let resolveA!: (value: { hold: { id: string }; sessionId: string }) => void;
    const pendingA = new Promise<{ hold: { id: string }; sessionId: string }>((resolve) => {
      resolveA = resolve;
    });
    mockCreateForVenue.mockReturnValueOnce(pendingA);
    const { result, unmount } = setup();

    let selectAPromise!: Promise<void>;
    await act(async () => {
      selectAPromise = result.current.selectSlot(slotA);
      await Promise.resolve();
    });
    expect(mockCreateForVenue).toHaveBeenCalledTimes(1);
    unmount();

    await act(async () => {
      resolveA(holdFor("h1"));
      await selectAPromise;
    });

    expect(mockReleaseForVenue).toHaveBeenCalledWith("oak", "h1");
  });

  it("ignores a second confirm call while modifyManaged is already in flight", async () => {
    let resolveModify!: (value: { id: string }) => void;
    const pendingModify = new Promise<{ id: string }>((resolve) => {
      resolveModify = resolve;
    });
    mockCreateForVenue.mockResolvedValueOnce(holdFor("h1"));
    mockModifyManaged.mockReturnValueOnce(pendingModify);
    const { result } = setup();
    await act(() => result.current.selectSlot(slotA));

    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    act(() => {
      first = result.current.confirm();
      second = result.current.confirm();
    });

    await act(async () => {
      resolveModify({ id: "res_1" });
      await Promise.all([first, second]);
    });

    expect(mockModifyManaged).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("done");
  });
});
