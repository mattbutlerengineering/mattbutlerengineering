import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCopyToClipboard } from "./useCopyToClipboard.js";

describe("useCopyToClipboard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts with copied=false", () => {
    const { result } = renderHook(() => useCopyToClipboard());
    expect(result.current.copied).toBe(false);
  });

  it("copies text and sets copied=true", async () => {
    const { result } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("hello world");
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("hello world");
    expect(result.current.copied).toBe(true);
  });

  it("resets copied to false after 2s", async () => {
    const { result } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("hello");
    });
    expect(result.current.copied).toBe(true);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.copied).toBe(false);
  });

  it("falls back to window.prompt when clipboard API fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.assign(navigator, { clipboard: { writeText } });
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue(null);

    const { result } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("fallback text");
    });
    expect(promptSpy).toHaveBeenCalledWith("Copy to clipboard:", "fallback text");
    // Nothing reached the clipboard, so the UI must not say "Copied!"
    expect(result.current.copied).toBe(false);
    promptSpy.mockRestore();
  });

  it("handles missing clipboard API (no writeText)", async () => {
    Object.assign(navigator, { clipboard: {} });
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue(null);

    const { result } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("no clipboard");
    });
    expect(promptSpy).toHaveBeenCalledWith("Copy to clipboard:", "no clipboard");
    expect(result.current.copied).toBe(false);
    promptSpy.mockRestore();
  });

  it("drops an earlier copied=true when the next copy fails", async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new Error("denied"));
    Object.assign(navigator, { clipboard: { writeText } });
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue(null);

    const { result } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("first");
    });
    await act(async () => {
      await result.current.copy("second");
    });
    expect(result.current.copied).toBe(false);
    promptSpy.mockRestore();
  });

  it("returns true when clipboard write succeeds", async () => {
    const { result } = renderHook(() => useCopyToClipboard());
    let returnValue: boolean | undefined;
    await act(async () => {
      returnValue = await result.current.copy("success text");
    });
    expect(returnValue).toBe(true);
  });

  it("returns false when clipboard write fails (fallback to prompt)", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.assign(navigator, { clipboard: { writeText } });
    vi.spyOn(window, "prompt").mockReturnValue(null);

    const { result } = renderHook(() => useCopyToClipboard());
    let returnValue: boolean | undefined;
    await act(async () => {
      returnValue = await result.current.copy("fail text");
    });
    expect(returnValue).toBe(false);
    vi.restoreAllMocks();
  });

  it("returns false when clipboard API is missing (fallback to prompt)", async () => {
    Object.assign(navigator, { clipboard: {} });
    vi.spyOn(window, "prompt").mockReturnValue(null);

    const { result } = renderHook(() => useCopyToClipboard());
    let returnValue: boolean | undefined;
    await act(async () => {
      returnValue = await result.current.copy("no api text");
    });
    expect(returnValue).toBe(false);
    vi.restoreAllMocks();
  });

  it("clears previous timeout when copy is called multiple times", async () => {
    const { result } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("first");
    });
    expect(result.current.copied).toBe(true);
    // Advance 1s (not enough for full reset)
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {
      await result.current.copy("second");
    });
    expect(result.current.copied).toBe(true);
    // Advance 2s from the second copy, should reset
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.copied).toBe(false);
  });

  it("clears the 2s reset timer on unmount", async () => {
    const { result, unmount } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("hello");
    });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not schedule timer or update state if unmounted while clipboard write is pending", async () => {
    let resolveWrite: (() => void) | undefined;
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveWrite = resolve;
        })
    );
    Object.assign(navigator, { clipboard: { writeText } });

    const { result, unmount } = renderHook(() => useCopyToClipboard());
    let copyPromise: Promise<boolean>;
    act(() => {
      copyPromise = result.current.copy("slow");
    });

    unmount();
    await act(async () => {
      resolveWrite?.();
      await copyPromise!;
    });

    expect(vi.getTimerCount()).toBe(0);
  });
});
