import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { PaperStreet } from "./PaperStreet.js";

type Callback = IntersectionObserverCallback;

function stubObserver() {
  const callbacks: Callback[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: Callback) {
        callbacks.push(callback);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
  );
  return callbacks;
}

describe("PaperStreet", () => {
  afterEach(() => vi.unstubAllGlobals());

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

  it("pauses its ambient motion while it is off screen", () => {
    const callbacks = stubObserver();
    render(<PaperStreet lit={false} />);
    const street = screen.getByTestId("paper-street");
    const report = (isIntersecting: boolean) =>
      act(() =>
        callbacks.forEach((callback) =>
          callback(
            [{ isIntersecting, target: street } as unknown as IntersectionObserverEntry],
            {} as IntersectionObserver
          )
        )
      );

    report(false);
    expect(street).toHaveAttribute("data-paused", "");
    report(true);
    expect(street).not.toHaveAttribute("data-paused");
  });

  it("still renders where there is no IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<PaperStreet lit={false} />);
    expect(screen.getByTestId("paper-street").querySelectorAll("svg").length).toBeGreaterThan(0);
  });
});
