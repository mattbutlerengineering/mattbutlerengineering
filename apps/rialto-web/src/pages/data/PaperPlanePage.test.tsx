import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaperPlanePage } from "./PaperPlanePage.js";

describe("PaperPlanePage", () => {
  it("remounts the demo from the replay button", async () => {
    const user = userEvent.setup();
    render(<PaperPlanePage />);
    const first = screen.getByText("Your reply is on its way.");

    await user.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByText("Your reply is on its way.")).not.toBe(first);
  });
});
