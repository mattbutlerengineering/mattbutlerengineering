import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { PaperStreet } from "./PaperStreet.js";

type Callback = IntersectionObserverCallback;

function stubObserver() {
  const instances: { callback: Callback; options?: IntersectionObserverInit }[] = [];
  class CapturingObserver {
    constructor(callback: Callback, options?: IntersectionObserverInit) {
      instances.push({ callback, options });
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", CapturingObserver);
  return instances;
}

function report(instances: ReturnType<typeof stubObserver>, isIntersecting: boolean) {
  act(() =>
    instances.forEach(({ callback }) =>
      callback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
    )
  );
}

describe("PaperStreet playback", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("holds its motion until the street is on screen, then plays it", () => {
    const instances = stubObserver();
    render(<PaperStreet lit={false} />);
    const street = screen.getByTestId("paper-street");
    expect(street).not.toHaveAttribute("data-playing");
    report(instances, true);
    expect(street).toHaveAttribute("data-playing", "");
  });

  it("rewinds off screen so it plays again on return", () => {
    const instances = stubObserver();
    render(<PaperStreet lit={false} />);
    const street = screen.getByTestId("paper-street");
    report(instances, true);
    report(instances, false);
    expect(street).not.toHaveAttribute("data-playing");
    report(instances, true);
    expect(street).toHaveAttribute("data-playing", "");
  });

  it("asks for a real share of the street, not a one-pixel touch", () => {
    const instances = stubObserver();
    render(<PaperStreet lit={false} />);
    const threshold = instances[0]?.options?.threshold;
    expect(threshold).toBeGreaterThanOrEqual(0.2);
  });

  it("plays at once where IntersectionObserver is missing", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<PaperStreet lit={false} />);
    expect(screen.getByTestId("paper-street")).toHaveAttribute("data-playing", "");
  });
});

describe("PaperStreet", () => {
  it("is decoration: hidden from assistive tech, with no text of its own", () => {
    render(<PaperStreet lit={false} />);
    const street = screen.getByTestId("paper-street");
    expect(street).toHaveAttribute("aria-hidden", "true");
    expect(street.textContent).toBe("");
  });

  it("turns its lights on only when lit", () => {
    const { rerender } = render(<PaperStreet lit={false} />);
    expect(screen.getByTestId("paper-street")).not.toHaveAttribute("data-lit");
    rerender(<PaperStreet lit />);
    expect(screen.getByTestId("paper-street")).toHaveAttribute("data-lit", "");
  });
});
