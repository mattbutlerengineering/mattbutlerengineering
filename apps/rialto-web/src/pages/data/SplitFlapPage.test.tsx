import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SplitFlapPage } from "./SplitFlapPage.js";

describe("SplitFlapPage arrival status", () => {
  it("exposes the selected status and moves it when another option is activated", async () => {
    const user = userEvent.setup();
    render(<SplitFlapPage />);

    const group = screen.getByRole("group", { name: "Arrival status" });
    const arrived = within(group).getByRole("button", { name: "ARRIVED" });
    const onTime = within(group).getByRole("button", { name: "ON TIME" });
    const delayed = within(group).getByRole("button", { name: "DELAYED" });
    const boarding = within(group).getByRole("button", { name: "BOARDING" });
    const cancelled = within(group).getByRole("button", { name: "CANCELLED" });

    expect(arrived).toHaveAttribute("aria-pressed", "true");
    expect(onTime).toHaveAttribute("aria-pressed", "false");
    expect(delayed).toHaveAttribute("aria-pressed", "false");
    expect(boarding).toHaveAttribute("aria-pressed", "false");
    expect(cancelled).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("img", { name: "Flight status: arrived" })).toBeInTheDocument();

    delayed.focus();
    await user.keyboard("{Enter}");

    expect(delayed).toHaveAttribute("aria-pressed", "true");
    expect(arrived).toHaveAttribute("aria-pressed", "false");
    expect(onTime).toHaveAttribute("aria-pressed", "false");
    expect(boarding).toHaveAttribute("aria-pressed", "false");
    expect(cancelled).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("img", { name: "Flight status: delayed" })).toBeInTheDocument();

    boarding.focus();
    await user.keyboard(" ");

    expect(boarding).toHaveAttribute("aria-pressed", "true");
    expect(delayed).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("img", { name: "Flight status: boarding" })).toBeInTheDocument();
  });
});
