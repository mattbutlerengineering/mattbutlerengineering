import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { RefObject } from "react";
import { STAGES } from "./tour-script.js";
import { useTourPlayback } from "./useTourPlayback.js";

type IoCallback = (entries: { isIntersecting: boolean }[]) => void;

let ioCallback: IoCallback | null = null;
const disconnect = vi.fn();

class FakeObserver {
  constructor(cb: IoCallback) {
    ioCallback = cb;
  }
  observe = vi.fn();
  disconnect = disconnect;
}

function makeBox(animations?: Animation[]): RefObject<HTMLElement | null> {
  const el = document.createElement("div");
  if (animations) {
    (el as unknown as { getAnimations: () => Animation[] }).getAnimations = () => animations;
  }
  return { current: el };
}

function fakeAnimation(): Animation & {
  pause: ReturnType<typeof vi.fn>;
  play: ReturnType<typeof vi.fn>;
} {
  const anim = {
    playState: "running",
    pause: vi.fn(() => {
      anim.playState = "paused";
    }),
    play: vi.fn(() => {
      anim.playState = "running";
    }),
  };
  return anim as unknown as Animation & {
    pause: ReturnType<typeof vi.fn>;
    play: ReturnType<typeof vi.fn>;
  };
}

function setOnScreen(isIntersecting: boolean): void {
  act(() => ioCallback?.([{ isIntersecting }]));
}

function setTabVisible(visible: boolean): void {
  Object.defineProperty(document, "visibilityState", {
    value: visible ? "visible" : "hidden",
    configurable: true,
  });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const first = STAGES[0]!.durationMs;

beforeEach(() => {
  vi.useFakeTimers();
  ioCallback = null;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  setTabVisible(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useTourPlayback", () => {
  it("advances through the five stages in order and rests on stage 5", () => {
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    const seen = [result.current.stage];
    for (const s of STAGES) {
      act(() => {
        vi.advanceTimersByTime(s.durationMs);
      });
      seen.push(result.current.stage);
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 4]);
    expect(result.current.done).toBe(true);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.stage).toBe(4);
  });

  it("resume continues with the remaining time of the stage", () => {
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    act(() => {
      vi.advanceTimersByTime(first - 2_000);
    });
    act(() => result.current.togglePause());
    expect(result.current.paused).toBe(true);
    act(() => {
      vi.advanceTimersByTime(100_000);
    });
    expect(result.current.stage).toBe(0);
    act(() => result.current.togglePause());
    act(() => {
      vi.advanceTimersByTime(1_999);
    });
    expect(result.current.stage).toBe(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.stage).toBe(1);
  });

  it("pauses off screen and resumes with the remaining time", () => {
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    act(() => {
      vi.advanceTimersByTime(first - 1_000);
    });
    setOnScreen(false);
    act(() => {
      vi.advanceTimersByTime(50_000);
    });
    expect(result.current.stage).toBe(0);
    setOnScreen(true);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.stage).toBe(1);
  });

  it("pauses in a hidden tab", () => {
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    setTabVisible(false);
    act(() => {
      vi.advanceTimersByTime(50_000);
    });
    expect(result.current.stage).toBe(0);
    setTabVisible(true);
    act(() => {
      vi.advanceTimersByTime(first);
    });
    expect(result.current.stage).toBe(1);
  });

  it("scrolling back does not undo the user's Pause", () => {
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    act(() => result.current.togglePause());
    setOnScreen(false);
    setOnScreen(true);
    setTabVisible(false);
    setTabVisible(true);
    act(() => {
      vi.advanceTimersByTime(100_000);
    });
    expect(result.current.paused).toBe(true);
    expect(result.current.stage).toBe(0);
  });

  it("replay works while paused: back to stage 1, playing, new run", () => {
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    act(() => {
      vi.advanceTimersByTime(first);
    });
    act(() => result.current.togglePause());
    const run = result.current.run;
    act(() => result.current.replay());
    expect(result.current.stage).toBe(0);
    expect(result.current.paused).toBe(false);
    expect(result.current.run).toBe(run + 1);
    act(() => {
      vi.advanceTimersByTime(first);
    });
    expect(result.current.stage).toBe(1);
  });

  it("replay after done restarts the full first stage", () => {
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    for (const s of STAGES) {
      act(() => {
        vi.advanceTimersByTime(s.durationMs);
      });
    }
    expect(result.current.done).toBe(true);
    act(() => result.current.replay());
    expect(result.current.done).toBe(false);
    act(() => {
      vi.advanceTimersByTime(first - 1);
    });
    expect(result.current.stage).toBe(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.stage).toBe(1);
  });

  it("pauses running animations when not running and plays them on resume", () => {
    const anim = fakeAnimation();
    const { result } = renderHook(() => useTourPlayback(makeBox([anim])));
    act(() => result.current.togglePause());
    expect(anim.pause).toHaveBeenCalled();
    act(() => result.current.togglePause());
    expect(anim.play).toHaveBeenCalled();
  });

  it("does not throw without IntersectionObserver or getAnimations", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const { result } = renderHook(() => useTourPlayback(makeBox()));
    act(() => result.current.togglePause());
    act(() => result.current.togglePause());
    act(() => {
      vi.advanceTimersByTime(first);
    });
    expect(result.current.stage).toBe(1);
  });

  it("disconnects the observer on unmount", () => {
    const { unmount } = renderHook(() => useTourPlayback(makeBox()));
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
