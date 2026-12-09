import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { DateAvailability } from "@mbe/types";
import { useEditDates } from "./useEditDates.js";

const getDates = vi.fn<(params: { partySize: number }) => Promise<DateAvailability[]>>();
const api = { availability: { getDates } };
vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => api }));

const dayAt = (date: string) => [{ date, hasAvailability: true }] as DateAvailability[];

function deferred() {
  let resolve!: (dates: DateAvailability[]) => void;
  const promise = new Promise<DateAvailability[]>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("useEditDates", () => {
  it("asks from the given day through 59 days later", async () => {
    getDates.mockReset();
    getDates.mockResolvedValue(dayAt("2026-05-14"));
    renderHook(() => useEditDates("venue-1", "2026-05-14", "4"));
    await waitFor(() =>
      expect(getDates).toHaveBeenCalledWith(
        expect.objectContaining({
          venueId: "venue-1",
          startDate: "2026-05-14",
          endDate: "2026-07-12",
          partySize: 4,
        })
      )
    );
  });

  it("keeps the newest party size's answer when an older request resolves last", async () => {
    const two = deferred();
    const six = deferred();
    getDates.mockReset();
    getDates.mockImplementation(({ partySize }) => (partySize === 2 ? two.promise : six.promise));
    const { result, rerender } = renderHook(
      ({ party }) => useEditDates("venue-1", "2026-05-14", party),
      { initialProps: { party: "2" } }
    );
    rerender({ party: "6" });
    await waitFor(() => expect(getDates).toHaveBeenCalledTimes(2));

    await act(async () => {
      six.resolve(dayAt("2026-05-20"));
      await six.promise;
    });
    await act(async () => {
      two.resolve(dayAt("2026-05-15"));
      await two.promise;
    });

    expect(result.current?.[0]?.date).toBe("2026-05-20");
  });
});
