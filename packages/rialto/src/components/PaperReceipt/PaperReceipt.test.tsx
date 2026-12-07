import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperReceipt } from "./PaperReceipt";

describe("PaperReceipt", () => {
  it("renders its content as readable text", () => {
    render(<PaperReceipt>Covers 84</PaperReceipt>);
    expect(screen.getByText("Covers 84")).not.toHaveAttribute("aria-hidden");
  });

  it("keeps the printer slot decorative", () => {
    const { container } = render(<PaperReceipt>Body</PaperReceipt>);
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
  });

  it("marks reduced motion and forwards ref, className and attributes", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <PaperReceipt ref={ref} className="custom" aria-label="Tally">
        Body
      </PaperReceipt>
    );
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("aria-label", "Tally");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });

  it("stops moving under prefers-reduced-motion", () => {
    const css = readFileSync(resolve(__dirname, "PaperReceipt.module.css"), "utf8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
