import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NightShowcase } from "./NightShowcase.js";
import { NIGHT_SCENES } from "./night-timeline.js";

interface Obs {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit | undefined;
  targets: Element[];
}
let observers: Obs[] = [];

beforeEach(() => {
  observers = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      o: Obs;
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.o = { callback, options, targets: [] };
        observers.push(this.o);
      }
      observe(el: Element) {
        this.o.targets.push(el);
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
  );
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setIntersecting(index: number, on: boolean) {
  const target = screen.getAllByTestId("night-step")[index]!;
  act(() => {
    for (const o of observers) {
      if (!o.targets.includes(target)) continue;
      o.callback(
        [{ isIntersecting: on, target } as unknown as IntersectionObserverEntry],
        {} as IntersectionObserver
      );
    }
  });
}

const playing = () =>
  screen.getAllByTestId("night-step").map((s) => s.hasAttribute("data-playing"));

describe("NightShowcase", () => {
  it("lays out nine steps, each with its copy", () => {
    render(<NightShowcase />);
    expect(screen.getAllByTestId("night-step")).toHaveLength(9);
    for (const s of NIGHT_SCENES) {
      expect(screen.getByRole("heading", { name: s.headline })).toBeTruthy();
      expect(screen.getByText(s.sub)).toBeTruthy();
    }
  });

  it("plays a step only while it intersects; the others stay still", () => {
    render(<NightShowcase />);
    expect(playing().every((p) => !p)).toBe(true);
    setIntersecting(4, true);
    expect(playing()).toEqual([false, false, false, false, true, false, false, false, false]);
    setIntersecting(4, false);
    expect(playing().every((p) => !p)).toBe(true);
    setIntersecting(4, true);
    expect(playing()[4]).toBe(true);
  });

  it("starts each step at a quarter on screen", () => {
    render(<NightShowcase />);
    const thresholds = observers.map((o) => o.options?.threshold);
    expect(thresholds).toContain(0.25);
  });

  it("nav buttons scroll to their step and do not start any timer", () => {
    const spy = vi.spyOn(globalThis, "setInterval");
    render(<NightShowcase />);
    fireEvent.click(screen.getByRole("button", { name: /20:10/ }));
    const target = screen.getAllByTestId("night-step")[4]!;
    expect(target.scrollIntoView).toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it("scrolls to the step named by the URL hash on mount, since the browser's own scroll ran before it existed", () => {
    window.location.hash = "#prep";
    render(<NightShowcase />);
    window.location.hash = "";
    expect(screen.getAllByTestId("night-step")[1]!.scrollIntoView).toHaveBeenCalled();
  });

  it("moves focus to the step after a hash landing, without a second scroll", () => {
    window.location.hash = "#prep";
    render(<NightShowcase />);
    window.location.hash = "";
    const step = screen.getAllByTestId("night-step")[1]!;
    expect(document.activeElement).toBe(step);
    expect(step.getAttribute("tabindex")).toBe("-1");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("leaves focus alone for a hash that is not a night step", () => {
    window.location.hash = "#nope";
    render(<NightShowcase />);
    window.location.hash = "";
    expect(document.activeElement).toBe(document.body);
  });

  it("does not scroll for a hash that is not a night step", () => {
    window.location.hash = "#nope";
    render(<NightShowcase />);
    window.location.hash = "";
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("marks the step in view as current in the nav", () => {
    render(<NightShowcase />);
    setIntersecting(2, true);
    expect(screen.getByRole("button", { name: /17:00/ }).getAttribute("aria-current")).toBe("step");
  });

  it("plays every step at once where IntersectionObserver is missing", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<NightShowcase />);
    expect(playing().every(Boolean)).toBe(true);
  });

  it("shows every step static under reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<NightShowcase />);
    setIntersecting(1, true);
    expect(playing().every((p) => !p)).toBe(true);
    expect(screen.getAllByTestId("night-step")).toHaveLength(9);
  });

  it("draws the paper street in the first six steps and leaves the rest for later slices", () => {
    render(<NightShowcase />);
    const hasStreet = screen
      .getAllByTestId("night-step")
      .map((step) => step.querySelector("[data-testid='paper-street']") !== null);
    expect(hasStreet).toEqual([true, true, true, true, true, true, false, false, false]);
  });

  it("shows the terrace and running-late note cards on the assistant and guest steps only", () => {
    render(<NightShowcase />);
    const steps = screen.getAllByTestId("night-step");
    const notes = steps.map((step) => step.querySelector("[data-testid='night-note']"));
    expect(notes.map((n) => n !== null)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(notes[4]?.textContent).toContain("Rain's coming. Block the terrace.");
    expect(notes[4]?.textContent).toContain("Terrace blocked 20:15 to close · Undo");
    expect(notes[5]?.textContent).toContain("Running 15 min late");
    expect(notes[5]?.textContent).toContain("Ito party · table for 4");
  });

  it("lights the sign and fills the book only at the doors", () => {
    render(<NightShowcase />);
    const steps = screen.getAllByTestId("night-step");
    const lit = [0, 1, 2].map((i) =>
      steps[i]!.querySelector("[data-testid='paper-street']")!.hasAttribute("data-lit")
    );
    const rows = [0, 1, 2].map((i) => steps[i]!.querySelectorAll("[data-part='book-row']").length);
    expect(lit).toEqual([false, false, true]);
    expect(rows).toEqual([0, 0, 6]);
  });

  it("lets the step decide when its street plays", () => {
    render(<NightShowcase />);
    const street = (i: number) =>
      screen.getAllByTestId("night-step")[i]!.querySelector("[data-testid='paper-street']")!;
    setIntersecting(2, true);
    expect(street(2).hasAttribute("data-playing")).toBe(true);
    expect(street(1).hasAttribute("data-playing")).toBe(false);
    setIntersecting(2, false);
    expect(street(2).hasAttribute("data-playing")).toBe(false);
  });
});
