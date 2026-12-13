import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DoDont } from "./DoDont.js";

const ITEMS = [
  {
    do: "Offer starters about the open reservation.",
    dont: "Show a blank box with a generic placeholder.",
    why: "A blank box hides what the agent can do.",
  },
  {
    do: "Say 'Checking Friday's covers'.",
    dont: "Say 'Processing…'.",
  },
] as const;

describe("DoDont", () => {
  it("renders one Do and one Don't entry per item", () => {
    render(<DoDont items={ITEMS} />);
    const sides = screen
      .getAllByRole("listitem")
      .filter((el) => el.querySelector("ul") === null)
      .map((el) => el.textContent ?? "");
    expect(sides.filter((text) => text.startsWith("Do") && !text.startsWith("Don't"))).toHaveLength(
      2
    );
    expect(sides.filter((text) => text.startsWith("Don't"))).toHaveLength(2);
  });

  it("shows the text of both sides and the optional reason", () => {
    render(<DoDont items={ITEMS} />);
    expect(screen.getByText("Offer starters about the open reservation.")).toBeInTheDocument();
    expect(screen.getByText("Show a blank box with a generic placeholder.")).toBeInTheDocument();
    expect(screen.getByText("A blank box hides what the agent can do.")).toBeInTheDocument();
  });

  it("omits the reason when none is given", () => {
    render(<DoDont items={[ITEMS[1]]} />);
    const group = screen.getByRole("list", { name: "Do and don't" });
    expect(within(group).queryByText(/hides what/)).not.toBeInTheDocument();
  });

  it("does not signal Do versus Don't by colour alone", () => {
    render(<DoDont items={[ITEMS[0]]} />);
    expect(screen.getByText("Do")).toBeInTheDocument();
    expect(screen.getByText("Don't")).toBeInTheDocument();
  });
});
