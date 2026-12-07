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
});
