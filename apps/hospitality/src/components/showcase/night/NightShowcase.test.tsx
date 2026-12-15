import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NightShowcase } from "./NightShowcase.js";
import { NIGHT_SCENES, HOLD_MS, MOVE_MS } from "./night-timeline.js";

let observers: { callback: IntersectionObserverCallback }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  observers = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        observers.push({ callback });
      }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
  );
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) =>
    setTimeout(() => {
      now += 16;
      cb(now);
    }, 16)
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setOnScreen(on: boolean) {
  act(() => {
    for (const o of observers) {
      o.callback([{ isIntersecting: on } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
  });
}

describe("NightShowcase", () => {
  it("renders a nav of nine buttons, one per hour", () => {
    render(<NightShowcase />);
    const nav = screen.getByRole("navigation");
    expect(nav.querySelectorAll("button")).toHaveLength(9);
    for (const s of NIGHT_SCENES) {
      expect(screen.getByRole("button", { name: new RegExp(s.hour) })).toBeTruthy();
    }
  });

  it("shows the first scene's copy, and the nav jumps to any scene", () => {
    render(<NightShowcase />);
    expect(screen.getByRole("heading", { name: NIGHT_SCENES[0]!.headline })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /20:10/ }));
    expect(screen.getByRole("heading", { name: NIGHT_SCENES[4]!.headline })).toBeTruthy();
    expect(screen.getByText(NIGHT_SCENES[4]!.sub)).toBeTruthy();
  });

  it("plays the scenes in order while on screen", () => {
    render(<NightShowcase />);
    setOnScreen(true);
    act(() => {
      vi.advanceTimersByTime(HOLD_MS + MOVE_MS + 100);
    });
    expect(screen.getByRole("heading", { name: NIGHT_SCENES[1]!.headline })).toBeTruthy();
  });

  it("stops moving while off screen", () => {
    render(<NightShowcase />);
    setOnScreen(true);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    setOnScreen(false);
    act(() => {
      vi.advanceTimersByTime(HOLD_MS * 3);
    });
    expect(screen.getByRole("heading", { name: NIGHT_SCENES[0]!.headline })).toBeTruthy();
  });
});
