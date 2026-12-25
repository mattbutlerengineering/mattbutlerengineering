import { renderHook, act } from "@testing-library/react";
import { useViewTransition } from "./useViewTransition";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../test/match-media";

stubMatchMedia([]);

function setStartViewTransition(value: unknown): void {
  Object.defineProperty(document, "startViewTransition", {
    value,
    configurable: true,
    writable: true,
  });
}

describe("useViewTransition", () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(document, "startViewTransition");

  afterEach(() => {
    act(() => setMatchingMedia([]));
    if (originalDescriptor) {
      Object.defineProperty(document, "startViewTransition", originalDescriptor);
    } else {
      Reflect.deleteProperty(document, "startViewTransition");
    }
  });

  it("does not throw outside RialtoProvider and runs update directly when API is absent", () => {
    setStartViewTransition(undefined);
    const update = vi.fn();
    const { result } = renderHook(() => useViewTransition());

    expect(result.current.supported).toBe(false);
    act(() => result.current.startTransition(update));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("uses document.startViewTransition when supported and full motion is enabled", () => {
    const startViewTransition = vi.fn((cb: () => void) => cb());
    setStartViewTransition(startViewTransition);
    const update = vi.fn();

    const { result } = renderHook(() => useViewTransition());
    expect(result.current.supported).toBe(true);
    act(() => result.current.startTransition(update));
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("bypasses startViewTransition when prefers-reduced-motion is active", () => {
    setMatchingMedia([PREFERS_REDUCED_MOTION]);
    const startViewTransition = vi.fn((cb: () => void) => cb());
    setStartViewTransition(startViewTransition);
    const update = vi.fn();

    const { result } = renderHook(() => useViewTransition());
    expect(result.current.supported).toBe(false);
    act(() => result.current.startTransition(update));
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("falls back to direct update if startViewTransition throws synchronously before callback", () => {
    const startViewTransition = vi.fn(() => {
      throw new Error("transition unavailable");
    });
    setStartViewTransition(startViewTransition);
    const update = vi.fn();

    const { result } = renderHook(() => useViewTransition());
    act(() => result.current.startTransition(update));
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("swallows rejected transition.finished promises without unhandled rejection", async () => {
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.reject(new Error("aborted")) };
    });
    setStartViewTransition(startViewTransition);
    const update = vi.fn();

    const { result } = renderHook(() => useViewTransition());
    act(() => result.current.startTransition(update));
    expect(update).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });
});
