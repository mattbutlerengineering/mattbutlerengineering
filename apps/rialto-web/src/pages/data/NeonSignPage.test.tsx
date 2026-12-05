import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NeonSignPage } from "./NeonSignPage.js";

function section(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: title });
  const root = heading.parentElement;
  if (!root) throw new Error(`missing section ${title}`);
  return root;
}

describe("NeonSignPage playground", () => {
  it("exposes the selected sign state and moves it when another option is activated", async () => {
    const user = userEvent.setup();
    render(<NeonSignPage />);

    const playground = section("Playground");
    const group = screen.getByRole("group", { name: "Sign state" });
    const open = within(group).getByRole("button", { name: "open" });
    const openingSoon = within(group).getByRole("button", { name: "opening-soon" });
    const closed = within(group).getByRole("button", { name: "closed" });
    const unset = within(group).getByRole("button", { name: "unset" });

    expect(open).toHaveAttribute("aria-pressed", "true");
    expect(openingSoon).toHaveAttribute("aria-pressed", "false");
    expect(closed).toHaveAttribute("aria-pressed", "false");
    expect(unset).toHaveAttribute("aria-pressed", "false");

    closed.focus();
    await user.keyboard("{Enter}");

    expect(closed).toHaveAttribute("aria-pressed", "true");
    expect(open).toHaveAttribute("aria-pressed", "false");
    expect(openingSoon).toHaveAttribute("aria-pressed", "false");
    expect(unset).toHaveAttribute("aria-pressed", "false");
    expect(
      within(playground).getByRole("img", { name: "Closed, opens Tuesday at 5:00 PM" })
    ).toBeInTheDocument();

    unset.focus();
    await user.keyboard(" ");

    expect(unset).toHaveAttribute("aria-pressed", "true");
    expect(closed).toHaveAttribute("aria-pressed", "false");
    expect(
      within(playground).getByRole("img", { name: "No operating hours set" })
    ).toBeInTheDocument();
  });

  it("names the word and frame tone groups and moves the pressed tone", async () => {
    const user = userEvent.setup();
    render(<NeonSignPage />);

    const tones = section("Tones");
    const word = within(tones).getByRole("group", { name: "Word" });
    const frame = within(tones).getByRole("group", { name: "Frame" });
    const wordRed = within(word).getByRole("button", { name: "red" });
    const wordGreen = within(word).getByRole("button", { name: "green" });
    const frameBlue = within(frame).getByRole("button", { name: "blue" });
    const framePink = within(frame).getByRole("button", { name: "pink" });

    expect(wordRed).toHaveAttribute("aria-pressed", "true");
    expect(wordGreen).toHaveAttribute("aria-pressed", "false");
    expect(frameBlue).toHaveAttribute("aria-pressed", "true");
    expect(framePink).toHaveAttribute("aria-pressed", "false");

    wordGreen.focus();
    await user.keyboard("{Enter}");
    expect(wordGreen).toHaveAttribute("aria-pressed", "true");
    expect(wordRed).toHaveAttribute("aria-pressed", "false");
    expect(frameBlue).toHaveAttribute("aria-pressed", "true");

    framePink.focus();
    await user.keyboard(" ");
    expect(framePink).toHaveAttribute("aria-pressed", "true");
    expect(frameBlue).toHaveAttribute("aria-pressed", "false");
    expect(wordGreen).toHaveAttribute("aria-pressed", "true");
  });
});
