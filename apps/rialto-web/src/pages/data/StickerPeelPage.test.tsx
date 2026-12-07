import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StickerPeelPage } from "./StickerPeelPage.js";

describe("StickerPeelPage", () => {
  it("remounts the demo from the replay button", async () => {
    const user = userEvent.setup();
    render(<StickerPeelPage />);
    const first = screen.getByText("Booked");

    await user.click(screen.getByRole("button", { name: "Replay" }));

    expect(screen.getByText("Booked")).not.toBe(first);
  });
});
