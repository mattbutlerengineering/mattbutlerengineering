import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useSceneReveal } from "./useSceneReveal.js";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("@mattbutlerengineering/rialto/providers", () => ({
  useMotionPreset: () => ({ reduced: motion.reduced }),
}));

function Probe() {
  const { ref, revealed } = useSceneReveal();
  return <div ref={ref} data-testid="probe" data-revealed={revealed} />;
}

function stubObserver() {
  const callbacks: IntersectionObserverCallback[] = [];
  class CapturingObserver {
    constructor(callback: IntersectionObserverCallback) {
      callbacks.push(callback);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", CapturingObserver);
  return callbacks;
}

describe("useSceneReveal", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    motion.reduced = false;
  });

  it("does not reveal on a timer: a scene below the fold stays unrevealed (#12109)", () => {
    vi.useFakeTimers();
    stubObserver();
    render(<Probe />);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByTestId("probe")).toHaveAttribute("data-revealed", "false");
  });

  it("reveals when the scene scrolls into view and stays revealed after it leaves", () => {
    const callbacks = stubObserver();
    render(<Probe />);
    const fire = (isIntersecting: boolean) =>
      act(() =>
        callbacks.forEach((cb) =>
          cb([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
        )
      );
    fire(true);
    expect(screen.getByTestId("probe")).toHaveAttribute("data-revealed", "true");
    fire(false);
    expect(screen.getByTestId("probe")).toHaveAttribute("data-revealed", "true");
  });

  it("shows the finished scene at once under reduced motion", () => {
    stubObserver();
    motion.reduced = true;
    render(<Probe />);
    expect(screen.getByTestId("probe")).toHaveAttribute("data-revealed", "true");
  });

  it("shows the finished scene where IntersectionObserver is missing", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<Probe />);
    expect(screen.getByTestId("probe")).toHaveAttribute("data-revealed", "true");
  });
});
