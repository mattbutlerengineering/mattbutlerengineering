import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { setMatchingMedia, stubMatchMedia } from "../../test/match-media";
import { KitchenTimerLoader } from "./KitchenTimerLoader";

const readCss = () => readFileSync(resolve(__dirname, "KitchenTimerLoader.module.css"), "utf8");
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

stubMatchMedia([REDUCED_MOTION]);

describe("KitchenTimerLoader", () => {
  it("is an image named by its aria-label, with the drawing hidden", () => {
    const { container } = render(<KitchenTimerLoader aria-label="Plating your order" />);
    expect(screen.getByRole("img", { name: "Plating your order" })).toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("svg")).toHaveAttribute("focusable", "false");
  });

  it("has no progress semantics", () => {
    const { container } = render(<KitchenTimerLoader aria-label="x" />);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(container.querySelector("[aria-valuenow], [aria-busy], audio")).toBeNull();
  });

  it("defaults to size md and applies the requested size", () => {
    const { container, rerender } = render(<KitchenTimerLoader aria-label="x" />);
    expect(container.firstElementChild!.className).toMatch(/sizeMd/);
    rerender(<KitchenTimerLoader aria-label="x" size="sm" />);
    expect(container.firstElementChild!.className).toMatch(/sizeSm/);
    rerender(<KitchenTimerLoader aria-label="x" size="lg" />);
    expect(container.firstElementChild!.className).toMatch(/sizeLg/);
  });

  it("holds still under reduced motion and forwards ref and className", () => {
    const ref = createRef<HTMLDivElement>();
    render(<KitchenTimerLoader ref={ref} aria-label="x" className="custom" />);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
    expect(ref.current!.className).toMatch(/reduced/);
  });

  it("draws a dial with tick marks and a pointer outside the turning part", () => {
    const { container } = render(<KitchenTimerLoader aria-label="x" />);
    const dial = container.querySelector('[class*="dial"]')!;
    expect(dial.querySelectorAll('[class*="tick"]')).toHaveLength(12);
    expect(container.querySelector('[class*="pointer"]')).not.toBeNull();
    expect(dial.querySelector('[class*="pointer"]')).toBeNull();
  });

  it("colors only through Rialto tokens", () => {
    const css = readCss();
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    for (const [, value] of css.matchAll(/^\s*(?:fill|stroke):\s*([^;]+);/gm)) {
      expect(value).toMatch(/^(none|var\(--rialto-)/);
    }
  });

  it("animates transform only", () => {
    const frames = readCss().match(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g) ?? [];
    expect(frames).toHaveLength(2);
    for (const block of frames) {
      const properties = [...block.matchAll(/^\s*([a-z-]+):/gm)].map((match) => match[1]);
      expect(new Set(properties)).toEqual(new Set(["transform"]));
    }
  });
});

describe("KitchenTimerLoader with motion allowed", () => {
  beforeAll(() => setMatchingMedia([]));
  afterAll(() => setMatchingMedia([REDUCED_MOTION]));

  it("does not mark itself reduced", () => {
    render(<KitchenTimerLoader aria-label="x" />);
    expect(screen.getByRole("img")).toHaveAttribute("data-reduced-motion", "false");
    expect(screen.getByRole("img").className).not.toMatch(/reduced/);
  });
});
