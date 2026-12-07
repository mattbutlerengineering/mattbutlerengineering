import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { PaperEnvelope } from "./PaperEnvelope";

describe("PaperEnvelope", () => {
  it("is open by default with the letter reachable", () => {
    const { container } = render(<PaperEnvelope front="For you">Come to dinner</PaperEnvelope>);
    expect(container.firstElementChild).toHaveAttribute("data-open", "true");
    expect(screen.getByText("Come to dinner")).not.toHaveAttribute("inert");
    expect(screen.getByText("Come to dinner")).not.toHaveAttribute("aria-hidden");
    expect(screen.getByText("For you")).toBeInTheDocument();
  });

  it("hides the letter from keyboard and AT while closed", () => {
    render(
      <PaperEnvelope open={false} front="For you">
        Come to dinner
      </PaperEnvelope>
    );
    expect(screen.getByText("Come to dinner")).toHaveAttribute("inert");
    expect(screen.getByText("Come to dinner")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("For you")).not.toHaveAttribute("aria-hidden");
  });

  it("marks reduced motion and forwards ref and attributes", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <PaperEnvelope ref={ref} className="custom">
        x
      </PaperEnvelope>
    );
    expect(ref.current).toBe(container.firstElementChild);
    expect(ref.current).toHaveClass("custom");
    expect(ref.current).toHaveAttribute("data-reduced-motion", "true");
  });
});
