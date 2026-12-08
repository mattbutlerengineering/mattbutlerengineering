import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaperTicketPage } from "./PaperTicketPage.js";

describe("PaperTicketPage", () => {
  it("remounts the demo from the replay button", async () => {
    const user = userEvent.setup();
    render(<PaperTicketPage />);
    const first = screen.getByText("Table for two, Friday at 7:30 PM");

    await user.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByText("Table for two, Friday at 7:30 PM")).not.toBe(first);
  });
});
