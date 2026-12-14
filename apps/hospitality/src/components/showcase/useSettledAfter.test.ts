import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSettledAfter } from "./useSettledAfter.js";

describe("useSettledAfter", () => {
  afterEach(() => vi.useRealTimers());

  it("stays false before the hold duration elapses", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSettledAfter(true, 5000));
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(4999));
    expect(result.current).toBe(false);
  });

  it("becomes true once active has held for the full duration", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSettledAfter(true, 5000));
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBe(true);
  });

  it("resets to false the instant active goes false, even after settling", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ active }) => useSettledAfter(active, 5000), {
      initialProps: { active: true },
    });
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBe(true);
    rerender({ active: false });
    expect(result.current).toBe(false);
  });

  it("never settles while active stays false", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSettledAfter(false, 5000));
    act(() => vi.advanceTimersByTime(10000));
    expect(result.current).toBe(false);
  });
});
