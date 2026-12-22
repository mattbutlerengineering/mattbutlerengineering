import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { act, render, screen } from "@testing-library/react";
import { setMatchingMedia, stubMatchMedia } from "../../test/match-media";
import { HOSPITALITY_SCENES, HospitalityScene } from "./HospitalityScene";

const readCss = () => readFileSync(resolve(__dirname, "HospitalityScene.module.css"), "utf8");
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

stubMatchMedia([REDUCED_MOTION]);

describe("HospitalityScene", () => {
  it.each(HOSPITALITY_SCENES)(
    "renders scene %s as an accessible image with a hidden svg",
    (scene) => {
      const label = `Hospitality action: ${scene}`;
      const { container } = render(<HospitalityScene scene={scene} aria-label={label} />);
      const root = screen.getByRole("img", { name: label });
      expect(root).toHaveAttribute("data-scene", scene);
      const svg = container.querySelector("svg");
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("focusable", "false");
    }
  );

  it("defaults to size md, looping, and not paused, and applies overrides", () => {
    const ref = createRef<HTMLDivElement>();
    const { rerender } = render(
      <HospitalityScene ref={ref} scene="door" aria-label="Welcome" className="custom" />
    );
    expect(ref.current).toHaveClass("custom");
    expect(ref.current!.className).toMatch(/sizeMd/);
    expect(ref.current).toHaveAttribute("data-loop", "true");
    expect(ref.current).toHaveAttribute("data-paused", "false");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
    expect(ref.current!.className).toMatch(/reduced/);

    rerender(<HospitalityScene ref={ref} scene="door" aria-label="Welcome" size="sm" />);
    expect(ref.current!.className).toMatch(/sizeSm/);

    rerender(
      <HospitalityScene
        ref={ref}
        scene="cloche"
        aria-label="Served"
        size="lg"
        loop={false}
        paused
      />
    );
    expect(ref.current!.className).toMatch(/sizeLg/);
    expect(ref.current!.className).toMatch(/once/);
    expect(ref.current!.className).toMatch(/paused/);
    expect(ref.current).toHaveAttribute("data-loop", "false");
    expect(ref.current).toHaveAttribute("data-paused", "true");
  });

  it("pauses automatically when scrolled offscreen and resumes when visible", () => {
    const original = globalThis.IntersectionObserver;
    let notify: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;

    class FakeIntersectionObserver {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        notify = cb;
      }
      observe() {}
      disconnect() {}
    }

    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;

    try {
      render(<HospitalityScene scene="chair" aria-label="Pulling out a chair" />);
      const root = screen.getByRole("img", { name: "Pulling out a chair" });
      expect(root).toHaveAttribute("data-paused", "false");

      act(() => {
        notify?.([{ isIntersecting: false }]);
      });
      expect(root).toHaveAttribute("data-paused", "true");
      expect(root.className).toMatch(/paused/);

      act(() => {
        notify?.([{ isIntersecting: true }]);
      });
      expect(root).toHaveAttribute("data-paused", "false");
      expect(root.className).not.toMatch(/paused/);
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });

  it("assigns distinct clipPath ids to multiple pour instances", () => {
    const { container } = render(
      <>
        <HospitalityScene scene="pour" aria-label="First pour" />
        <HospitalityScene scene="pour" aria-label="Second pour" />
      </>
    );
    const ids = [...container.querySelectorAll("clipPath")].map((el) => el.getAttribute("id"));
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("colors only through Rialto tokens", () => {
    const css = readCss();
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    for (const [, value] of css.matchAll(/^\s*(?:fill|stroke):\s*([^;]+);/gm)) {
      expect(value).toMatch(/^(none|var\(--rialto-)/);
    }
  });

  it("animates only transform and opacity with token durations", () => {
    const css = readCss();
    const frames = css.match(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g) ?? [];
    expect(frames.length).toBeGreaterThanOrEqual(10);
    for (const block of frames) {
      const properties = [...block.matchAll(/^\s*([a-z-]+):/gm)].map((match) => match[1]);
      expect(properties.length).toBeGreaterThan(0);
      for (const prop of properties) {
        expect(["transform", "opacity"]).toContain(prop);
      }
    }

    const animationLines = [...css.matchAll(/^\s*animation:\s*([^;]+);/gm)].map((m) => m[1] ?? "");
    expect(animationLines.length).toBeGreaterThan(0);
    for (const value of animationLines) {
      expect(value === "none" || value.includes("var(--hospitalityscene-cycle)")).toBe(true);
    }
  });
});

describe("HospitalityScene with motion allowed", () => {
  beforeAll(() => setMatchingMedia([]));
  afterAll(() => setMatchingMedia([REDUCED_MOTION]));

  it("does not mark itself reduced", () => {
    render(<HospitalityScene scene="candle" aria-label="Lighting a candle" />);
    const root = screen.getByRole("img", { name: "Lighting a candle" });
    expect(root).toHaveAttribute("data-reduced-motion", "false");
    expect(root.className).not.toMatch(/reduced/);
  });
});
