import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperTicket } from "./PaperTicket";

describe("PaperTicket", () => {
  it("renders the body and the stub", () => {
    render(<PaperTicket stub="No. 42">Table for two</PaperTicket>);
    expect(screen.getByText("Table for two")).toBeInTheDocument();
    expect(screen.getByText("No. 42")).toBeInTheDocument();
  });

  it("is torn by default and keeps the stub readable", () => {
    const { container } = render(<PaperTicket stub="No. 42">Body</PaperTicket>);
    expect(container.firstElementChild).toHaveAttribute("data-torn", "true");
    expect(screen.getByText("No. 42")).not.toHaveAttribute("aria-hidden");
  });

  it("can stay attached", () => {
    const { container } = render(
      <PaperTicket stub="s" torn={false}>
        Body
      </PaperTicket>
    );
    expect(container.firstElementChild).toHaveAttribute("data-torn", "false");
  });

  it("marks reduced motion and forwards ref, className and attributes", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <PaperTicket ref={ref} stub="s" className="custom" aria-label="Ticket">
        Body
      </PaperTicket>
    );
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("aria-label", "Ticket");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });

  it("lets an explicit dir=ltr beat an RTL ancestor", () => {
    const css = readFileSync(resolve(__dirname, "PaperTicket.module.css"), "utf8");
    const ancestorRules = css.match(/^\[dir="rtl"\] \.[^,{]+/gm) ?? [];
    expect(ancestorRules.length).toBeGreaterThan(0);
    for (const rule of ancestorRules) expect(rule).toContain(':not([dir="ltr"])');
  });
});
