import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PaperStreet } from "./PaperStreet.js";

describe("PaperStreet", () => {
  it("is decoration: hidden from assistive tech, with no text of its own", () => {
    render(<PaperStreet lit={false} />);
    const street = screen.getByTestId("paper-street");
    expect(street).toHaveAttribute("aria-hidden", "true");
    expect(street.textContent).toBe("");
  });

  it("turns its lights on only when lit", () => {
    const { rerender } = render(<PaperStreet lit={false} />);
    expect(screen.getByTestId("paper-street")).not.toHaveAttribute("data-lit");
    rerender(<PaperStreet lit />);
    expect(screen.getByTestId("paper-street")).toHaveAttribute("data-lit", "");
  });
});
