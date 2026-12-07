import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaperTearPage } from "./PaperTearPage.js";

describe("PaperTearPage", () => {
  it("remounts the demo from the replay button", async () => {
    const user = userEvent.setup();
    render(<PaperTearPage />);
    const first = screen.getByText("This page is not here.");

    await user.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByText("This page is not here.")).not.toBe(first);
  });
});
