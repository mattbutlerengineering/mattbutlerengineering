import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaperEnvelopePage } from "./PaperEnvelopePage.js";

describe("PaperEnvelopePage", () => {
  it("remounts the demo from the replay button", async () => {
    const user = userEvent.setup();
    render(<PaperEnvelopePage />);
    const first = screen.getByText("Join us on Friday at 7:30.");

    await user.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByText("Join us on Friday at 7:30.")).not.toBe(first);
  });
});
