import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaperFoldPage } from "./PaperFoldPage.js";

describe("PaperFoldPage", () => {
  it("folds and unfolds the menu card from the replay button", async () => {
    const user = userEvent.setup();
    render(<PaperFoldPage />);
    const card = screen.getByRole("group", { name: "Dinner menu" });
    expect(card).toHaveAttribute("data-open", "true");

    await user.click(screen.getByRole("button", { name: "Fold menu" }));
    expect(card).toHaveAttribute("data-open", "false");

    await user.click(screen.getByRole("button", { name: "Unfold menu" }));
    expect(card).toHaveAttribute("data-open", "true");
  });
});
