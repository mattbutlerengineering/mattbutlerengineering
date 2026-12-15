import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { PaperNightHero } from "./PaperNightHero.js";
import { PAPER_SCENES } from "./night-script.js";
import { clockText } from "./night-frame.js";
import enUS from "../../../i18n/catalogs/en-US.json";

const copy = enUS.showcase;
const signIn = vi.fn();

// rialto caches its device context at load, so the preference is set here instead.
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMotionPreset: () => ({ reduced: motion.reduced }),
}));

/** Lets a test say whether the hero is on screen. */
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
  return (isIntersecting: boolean) =>
    act(() =>
      callbacks.forEach((cb) =>
        cb([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
      )
    );
}

/** Advance fake time in frame-sized steps so the rAF loop runs, as a browser would. */
const run = (seconds: number) =>
  act(() => {
    for (let t = 0; t < seconds * 1000; t += 16) vi.advanceTimersByTime(16);
  });

const hero = () => screen.getByTestId("paper-night");
// An hour button's accessible name carries its visible time (WCAG 2.5.3), then the scene.
const hourName = (sceneName: string) => {
  const scene = PAPER_SCENES.find(
    (s) => copy.scenes[s.id as keyof typeof copy.scenes].name === sceneName
  );
  return `${clockText(scene?.hour ?? 0)}, ${sceneName}`;
};
const hourButton = (sceneName: string) =>
  within(hero()).getByRole("button", { name: hourName(sceneName) });
const stage = (sceneName: string) => hourButton(sceneName).getAttribute("aria-current");

describe("PaperNightHero", () => {
  let setOnScreen: ReturnType<typeof stubObserver>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    motion.reduced = false;
    signIn.mockReset();
    setOnScreen = stubObserver();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const renderHero = () => render(<PaperNightHero onSignIn={signIn} signingIn={false} />);

  it("opens on the afternoon: the first headline, its clock, and the first hour current", () => {
    renderHero();
    expect(within(hero()).getByRole("heading", { level: 1 })).toHaveTextContent(
      copy.scenes.hero.heading
    );
    expect(hero().querySelector("b")).toHaveTextContent("15:00");
    expect(stage(copy.scenes.hero.name)).toBe("step");
  });

  it("has one hour button per scene, named with its visible time then the scene", () => {
    renderHero();
    for (const scene of PAPER_SCENES) {
      const name = copy.scenes[scene.id as keyof typeof copy.scenes].name;
      const button = hourButton(name);
      expect(button, scene.id).toBeInTheDocument();
      expect(button.getAttribute("aria-label"), scene.id).toContain(button.textContent);
    }
    expect(hourButton(copy.scenes.rush.name)).toHaveAccessibleName("19:30, The rush");
  });

  it("carries the one Sign In button and a link on to the scenes", () => {
    renderHero();
    const buttons = screen.getAllByRole("button", { name: /sign in/i });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(within(hero()).getByRole("link", { name: copy.hero.start })).toHaveAttribute(
      "href",
      "#prep"
    );
  });

  it("rests on a scene, then moves to the next one on its own", () => {
    renderHero();
    run(4);
    expect(stage(copy.scenes.hero.name)).toBe("step");
    run(5);
    expect(stage(copy.scenes.prep.name)).toBe("step");
    expect(within(hero()).getByRole("heading", { level: 1 })).toHaveTextContent(
      copy.scenes.prep.heading
    );
  });

  it("jumps to the hour a visitor picks and shows that scene's caption", () => {
    renderHero();
    fireEvent.click(hourButton(copy.scenes.rush.name));
    run(4);
    expect(stage(copy.scenes.rush.name)).toBe("step");
    expect(within(hero()).getByRole("heading", { level: 1 })).toHaveTextContent(
      copy.scenes.rush.heading
    );
    expect(hero().querySelector("b")).toHaveTextContent("19:30");
  });

  it("marks the picked hour current at once, before the glide settles", () => {
    renderHero();
    fireEvent.click(hourButton(copy.scenes.rush.name));
    expect(stage(copy.scenes.rush.name)).toBe("step");
    expect(stage(copy.scenes.hero.name)).toBeNull();
  });

  it("stops advancing while paused, and a pick still glides there", () => {
    renderHero();
    const pause = within(hero()).getByRole("button", { name: copy.night.pause });
    fireEvent.click(pause);
    expect(pause).toHaveTextContent(copy.night.play);
    expect(pause).not.toHaveAttribute("aria-pressed");
    run(20);
    expect(stage(copy.scenes.hero.name)).toBe("step");

    fireEvent.click(hourButton(copy.scenes.guest.name));
    run(4);
    expect(stage(copy.scenes.guest.name)).toBe("step");
    run(20);
    expect(stage(copy.scenes.guest.name)).toBe("step");
  });

  it("resumes from where it paused", () => {
    renderHero();
    const pause = within(hero()).getByRole("button", { name: copy.night.pause });
    fireEvent.click(pause);
    run(20);
    fireEvent.click(within(hero()).getByRole("button", { name: copy.night.play }));
    run(10);
    expect(stage(copy.scenes.prep.name)).toBe("step");
  });

  it("does not advance while off screen, and picks up when it returns", () => {
    renderHero();
    setOnScreen(false);
    expect(hero()).toHaveAttribute("data-paused");
    run(30);
    expect(stage(copy.scenes.hero.name)).toBe("step");

    setOnScreen(true);
    expect(hero()).not.toHaveAttribute("data-paused");
    run(10);
    expect(stage(copy.scenes.prep.name)).toBe("step");
  });

  it("does not advance in a hidden tab", () => {
    renderHero();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    run(30);
    expect(stage(copy.scenes.hero.name)).toBe("step");
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });

  it("rolls the morning on into the next afternoon", () => {
    renderHero();
    fireEvent.click(hourButton(copy.scenes.morning.name));
    run(4);
    expect(hero().querySelector("b")).toHaveTextContent("07:00");
    run(7);
    expect(stage(copy.scenes.hero.name)).toBe("step");
    expect(hero().querySelector("b")).toHaveTextContent("15:00");
  });

  it("paints the clock's variables on the scene and lights the windows by evening", () => {
    renderHero();
    expect(hero().style.getPropertyValue("--pn-far")).toMatch(/^#/);
    const dayFar = hero().style.getPropertyValue("--pn-far");
    fireEvent.click(hourButton(copy.scenes.guest.name));
    run(4);
    expect(hero().style.getPropertyValue("--pn-far")).not.toBe(dayFar);
  });

  it("draws the street as decorative art, with the caption outside it", () => {
    renderHero();
    const art = hero().querySelector('[aria-hidden="true"] svg');
    expect(art).not.toBeNull();
    expect(art?.closest("h1")).toBeNull();
    expect(within(hero()).getByRole("heading", { level: 1 })).not.toHaveAttribute("aria-hidden");
  });

  describe("with reduced motion", () => {
    beforeEach(() => {
      motion.reduced = true;
    });

    it("stays on the first scene and starts paused", () => {
      renderHero();
      expect(hero()).toHaveAttribute("data-reduced");
      run(30);
      expect(stage(copy.scenes.hero.name)).toBe("step");
      expect(within(hero()).getByRole("button", { name: copy.night.play })).not.toHaveAttribute(
        "aria-pressed"
      );
    });

    it("still jumps to an hour, at once", () => {
      renderHero();
      fireEvent.click(hourButton(copy.scenes.close.name));
      run(0.2);
      expect(stage(copy.scenes.close.name)).toBe("step");
    });
  });
});
