import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FeedbackOverlaySections } from "./FeedbackOverlaySections";

describe("FeedbackOverlaySections", () => {
  it("names every progress bar (axe aria-progressbar-name, #7188)", () => {
    render(<FeedbackOverlaySections />);
    for (const bar of screen.getAllByRole("progressbar")) {
      expect(bar).toHaveAccessibleName();
    }
  });

  it("does not render Dialog or Drawer open on initial mount", () => {
    render(<FeedbackOverlaySections />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens and closes the Dialog via its trigger and Escape", async () => {
    const user = userEvent.setup();
    render(<FeedbackOverlaySections />);

    await user.click(screen.getByRole("button", { name: "Open dialog" }));
    expect(screen.getByRole("dialog", { name: "Confirm Action" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Confirm Action" })).not.toBeInTheDocument();
  });

  it("opens and closes the Drawer via its trigger and Escape", async () => {
    const user = userEvent.setup();
    render(<FeedbackOverlaySections />);

    await user.click(screen.getByRole("button", { name: "Open drawer" }));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  });
});
