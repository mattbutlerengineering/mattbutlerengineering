import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperPlane } from "./PaperPlane";

describe("PaperPlane", () => {
  it("renders the message and keeps the plane decorative", () => {
    const { container } = render(<PaperPlane>Reply sent</PaperPlane>);
    expect(screen.getByText("Reply sent")).toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("renders without a message", () => {
    const { container } = render(<PaperPlane />);
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("marks reduced motion and forwards ref, className and attributes", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(<PaperPlane ref={ref} className="custom" aria-label="Sent" />);
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("aria-label", "Sent");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });

  it("stops flying under prefers-reduced-motion and mirrors under RTL", () => {
    const css = readFileSync(resolve(__dirname, "PaperPlane.module.css"), "utf8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(':not([dir="ltr"])');
  });
});
