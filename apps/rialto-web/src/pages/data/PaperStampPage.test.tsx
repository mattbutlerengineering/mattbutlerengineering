import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaperStampPage } from "./PaperStampPage.js";

describe("PaperStampPage", () => {
  it("remounts the demo from the replay button", async () => {
    const user = userEvent.setup();
    render(<PaperStampPage />);
    const first = screen.getByText("Confirmed");

    await user.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByText("Confirmed")).not.toBe(first);
  });
});
