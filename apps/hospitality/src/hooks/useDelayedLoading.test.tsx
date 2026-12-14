import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOADING_DELAY_MS, useDelayedLoading } from "./useDelayedLoading.js";

describe("useDelayedLoading (ADR-057, 200 ms target)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses a 200 ms delay", () => {
    expect(LOADING_DELAY_MS).toBe(200);
  });

  it("shows nothing at first while loading", () => {
    const { result } = renderHook(() => useDelayedLoading(true));
    expect(result.current).toBe(false);
  });

  it("shows nothing just under the delay", () => {
    const { result } = renderHook(() => useDelayedLoading(true));
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
    });
    expect(result.current).toBe(false);
  });

  it("shows the placeholder once the delay passes", () => {
    const { result } = renderHook(() => useDelayedLoading(true));
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    expect(result.current).toBe(true);
  });

  it("never shows when loading finishes inside the delay", () => {
    const { result, rerender } = renderHook(({ on }) => useDelayedLoading(on), {
      initialProps: { on: true },
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender({ on: false });
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS * 2);
    });
    expect(result.current).toBe(false);
  });

  it("hides at once when loading ends after the placeholder showed", () => {
    const { result, rerender } = renderHook(({ on }) => useDelayedLoading(on), {
      initialProps: { on: true },
    });
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    rerender({ on: false });
    expect(result.current).toBe(false);
  });

  it("restarts the delay when loading begins again", () => {
    const { result, rerender } = renderHook(({ on }) => useDelayedLoading(on), {
      initialProps: { on: true },
    });
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    rerender({ on: false });
    rerender({ on: true });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    expect(result.current).toBe(true);
  });

  it("accepts a custom delay", () => {
    const { result } = renderHook(() => useDelayedLoading(true, 50));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(result.current).toBe(true);
  });
});
