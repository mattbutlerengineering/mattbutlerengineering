import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperLoader } from "./PaperLoader";

describe("PaperLoader", () => {
  it("is an image named by its aria-label", () => {
    render(<PaperLoader aria-label="Finding tables" />);
    expect(screen.getByRole("img", { name: "Finding tables" })).toBeInTheDocument();
  });

  it("defaults to size md and applies the requested size", () => {
    const { container, rerender } = render(<PaperLoader aria-label="x" />);
    expect(container.firstElementChild!.className).toMatch(/sizeMd/);
    rerender(<PaperLoader aria-label="x" size="lg" />);
    expect(container.firstElementChild!.className).toMatch(/sizeLg/);
  });

  it("marks reduced motion and forwards ref and className", () => {
    const ref = createRef<HTMLDivElement>();
    render(<PaperLoader ref={ref} aria-label="x" className="custom" />);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });

  it("lets an explicit dir=ltr beat an RTL ancestor", () => {
    const css = readFileSync(resolve(__dirname, "PaperLoader.module.css"), "utf8");
    const ancestorRules = css.match(/^\[dir="rtl"\] \.[^,{]+/gm) ?? [];
    expect(ancestorRules.length).toBeGreaterThan(0);
    for (const rule of ancestorRules) expect(rule).toContain(':not([dir="ltr"])');
  });
});
