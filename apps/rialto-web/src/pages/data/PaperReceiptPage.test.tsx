import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaperReceiptPage } from "./PaperReceiptPage.js";

describe("PaperReceiptPage", () => {
  it("remounts the demo from the replay button", async () => {
    const user = userEvent.setup();
    render(<PaperReceiptPage />);
    const first = screen.getByText("84 covers, 31 table turns");

    await user.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByText("84 covers, 31 table turns")).not.toBe(first);
  });
});
