import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useVenueSave } from "./useVenueSave.js";

function pending() {
  let settle: { resolve: () => void; reject: (error: Error) => void } | undefined;
  const promise = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
  return { promise, ...settle! };
}

describe("useVenueSave", () => {
  it("holds each venue's running save and failure apart", async () => {
    const first = pending();
    const { result, rerender } = renderHook(({ venueId }) => useVenueSave(venueId), {
      initialProps: { venueId: "v-1" },
    });
    let saved: Promise<boolean> | undefined;
    act(() => {
      saved = result.current.save(() => first.promise);
    });
    expect(result.current.isSaving).toBe(true);

    rerender({ venueId: "v-2" });
    expect(result.current.isSaving).toBe(false);

    await act(async () => first.reject(new Error("boom")));
    await expect(saved).resolves.toBe(false);
    expect(result.current.saveError).toBeNull();

    rerender({ venueId: "v-1" });
    expect(result.current.isSaving).toBe(false);
    expect(result.current.saveError).toMatch(/Something went wrong/);

    act(() => result.current.clearError());
    expect(result.current.saveError).toBeNull();
  });

  it("starts only one save at a time for a venue", async () => {
    const first = pending();
    const { result } = renderHook(() => useVenueSave("v-1"));
    let writes = 0;
    const write = () => {
      writes += 1;
      return first.promise;
    };
    act(() => {
      void result.current.save(write);
      void result.current.save(write);
    });
    expect(writes).toBe(1);
    await act(async () => first.resolve());
    expect(result.current.isSaving).toBe(false);
  });
});
