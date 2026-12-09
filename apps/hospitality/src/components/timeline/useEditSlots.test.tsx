import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { TimeSlot } from "@mbe/types";
import { useEditSlots } from "./useEditSlots.js";

const getTimeSlots = vi.fn<(params: { partySize: number }) => Promise<TimeSlot[]>>();
const api = { availability: { getTimeSlots } };
vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => api }));

const slotAt = (time: string) => [{ time, available: true }] as unknown as TimeSlot[];

function deferred() {
  let resolve!: (slots: TimeSlot[]) => void;
  const promise = new Promise<TimeSlot[]>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("useEditSlots", () => {
  it("keeps the newest party size's answer when an older request resolves last", async () => {
    const two = deferred();
    const six = deferred();
    getTimeSlots.mockImplementation(({ partySize }) =>
      partySize === 2 ? two.promise : six.promise
    );
    const { result, rerender } = renderHook(
      ({ party }) => useEditSlots("venue-1", "2026-05-14", party),
      { initialProps: { party: "2" } }
    );
    rerender({ party: "6" });
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalledTimes(2));

    await act(async () => {
      six.resolve(slotAt("2026-05-14T19:00:00.000Z"));
      await six.promise;
    });
    await act(async () => {
      two.resolve(slotAt("2026-05-14T17:00:00.000Z"));
      await two.promise;
    });

    expect(result.current?.[0]?.time).toBe("2026-05-14T19:00:00.000Z");
  });

  it("never returns the previous date's slots for a new date, and ignores its late answer", async () => {
    const first = deferred();
    const second = deferred();
    getTimeSlots.mockReset();
    getTimeSlots
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { result, rerender } = renderHook(({ date }) => useEditSlots("venue-1", date, "4"), {
      initialProps: { date: "2026-05-14" },
    });
    await act(async () => {
      first.resolve(slotAt("2026-05-14T17:00:00.000Z"));
      await first.promise;
    });
    expect(result.current).not.toBeNull();
    rerender({ date: "2026-05-15" });
    expect(result.current).toBeNull();
    await act(async () => {
      second.resolve(slotAt("2026-05-15T19:00:00.000Z"));
      await second.promise;
    });
    expect(result.current?.[0]?.time).toBe("2026-05-15T19:00:00.000Z");
  });

  it("returns no slots while the party size is not a positive whole number", async () => {
    getTimeSlots.mockResolvedValue(slotAt("2026-05-14T17:00:00.000Z"));
    const { result, rerender } = renderHook(
      ({ party }) => useEditSlots("venue-1", "2026-05-14", party),
      { initialProps: { party: "4" } }
    );
    await waitFor(() => expect(result.current).not.toBeNull());
    rerender({ party: "" });
    expect(result.current).toBeNull();
  });
});
