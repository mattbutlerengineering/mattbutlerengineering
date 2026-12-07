import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperStamp } from "./PaperStamp";

describe("PaperStamp", () => {
  it("renders its label as real text", () => {
    render(<PaperStamp>Confirmed</PaperStamp>);
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
  });

  it("defaults to the success tone and a -8 degree tilt", () => {
    const { container } = render(<PaperStamp>Ok</PaperStamp>);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toMatch(/success/);
    expect(root.style.getPropertyValue("--paperstamp-tilt")).toBe("-8deg");
  });

  it("applies the requested tone and tilt, keeping caller styles", () => {
    const { container } = render(
      <PaperStamp tone="danger" tilt={4} style={{ margin: "1px" }}>
        Void
      </PaperStamp>
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toMatch(/danger/);
    expect(root.style.getPropertyValue("--paperstamp-tilt")).toBe("4deg");
    expect(root.style.margin).toBe("1px");
  });

  it("marks reduced motion and forwards the ref", () => {
    const ref = createRef<HTMLSpanElement>();
    const { container } = render(<PaperStamp ref={ref}>Ok</PaperStamp>);
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });

  it("keeps patchy ink dense enough to read", () => {
    const css = readFileSync(resolve(__dirname, "PaperStamp.module.css"), "utf8");
    const alphas = [...css.matchAll(/rgb\(0 0 0 \/ ([\d.]+)\)/g)].map((m) => Number(m[1]));
    expect(alphas.length).toBeGreaterThan(0);
    expect(Math.min(...alphas)).toBeGreaterThanOrEqual(0.85);
  });

  // At scale(2) the invisible first frame was wider than a phone and scrolled it sideways.
  it("presses in from a scale small enough to stay inside a narrow page", () => {
    const css = readFileSync(resolve(__dirname, "PaperStamp.module.css"), "utf8");
    const scales = [...css.matchAll(/scale\(([\d.]+)\)/g)].map((match) => Number(match[1]));
    expect(scales.length).toBeGreaterThan(0);
    expect(Math.max(...scales)).toBeLessThanOrEqual(1.3);
  });
});
