import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { useCreateClosure } from "./useClosures.js";

const createClosureV2 = vi.fn();

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ availability: { createClosureV2 } }),
}));

describe("useCreateClosure", () => {
  it("refreshes the Date exceptions counts, which a close from Edit this date changes (#7975)", async () => {
    createClosureV2.mockResolvedValue({ ruleId: "r", version: 2, changeId: "c" });
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useCreateClosure(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        venueId: "venue-1",
        idempotencyKey: "key-1",
        body: {} as never,
      });
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["closureSummaries"] });
  });
});
