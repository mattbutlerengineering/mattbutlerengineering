import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperTear } from "./PaperTear";

describe("PaperTear", () => {
  it("renders both halves as readable text", () => {
    render(<PaperTear lower="Lower half">Upper half</PaperTear>);
    expect(screen.getByText("Upper half")).not.toHaveAttribute("aria-hidden");
    expect(screen.getByText("Lower half")).not.toHaveAttribute("aria-hidden");
  });

  it("is torn by default and can stay whole", () => {
    const { container, rerender } = render(<PaperTear lower="b">a</PaperTear>);
    expect(container.firstElementChild).toHaveAttribute("data-torn", "true");
    rerender(
      <PaperTear lower="b" torn={false}>
        a
      </PaperTear>
    );
    expect(container.firstElementChild).toHaveAttribute("data-torn", "false");
  });

  it("marks reduced motion and forwards ref, className and attributes", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <PaperTear ref={ref} lower="b" className="custom" aria-label="Torn page">
        a
      </PaperTear>
    );
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("aria-label", "Torn page");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });

  it("stops moving under prefers-reduced-motion and mirrors under RTL", () => {
    const css = readFileSync(resolve(__dirname, "PaperTear.module.css"), "utf8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(':not([dir="ltr"])');
  });
});
