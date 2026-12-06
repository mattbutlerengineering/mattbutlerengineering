import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HandshakePage } from "./HandshakePage.js";

function pressed(group: HTMLElement, name: string): HTMLElement {
  return within(group).getByRole("button", { name });
}

describe("HandshakePage playground", () => {
  it("exposes the selected state and lane and moves them when another option is activated", async () => {
    const user = userEvent.setup();
    render(<HandshakePage />);

    const states = screen.getByRole("group", { name: "Handshake state" });
    const lanes = screen.getByRole("group", { name: "Lane" });

    expect(pressed(states, "idle")).toHaveAttribute("aria-pressed", "false");
    expect(pressed(states, "negotiating")).toHaveAttribute("aria-pressed", "true");
    expect(pressed(states, "settled")).toHaveAttribute("aria-pressed", "false");
    expect(pressed(states, "failed")).toHaveAttribute("aria-pressed", "false");
    expect(pressed(lanes, "Lane 0")).toHaveAttribute("aria-pressed", "true");
    expect(pressed(lanes, "Lane 1")).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("img", { name: "Playground — negotiating on lane 0" })
    ).toBeInTheDocument();

    pressed(states, "failed").focus();
    await user.keyboard(" ");

    expect(pressed(states, "failed")).toHaveAttribute("aria-pressed", "true");
    expect(pressed(states, "negotiating")).toHaveAttribute("aria-pressed", "false");
    expect(pressed(states, "idle")).toHaveAttribute("aria-pressed", "false");
    expect(pressed(states, "settled")).toHaveAttribute("aria-pressed", "false");
    expect(pressed(lanes, "Lane 0")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("img", { name: "Playground — failed on lane 0" })).toBeInTheDocument();

    pressed(lanes, "Lane 1").focus();
    await user.keyboard("{Enter}");

    expect(pressed(lanes, "Lane 1")).toHaveAttribute("aria-pressed", "true");
    expect(pressed(lanes, "Lane 0")).toHaveAttribute("aria-pressed", "false");
    expect(pressed(states, "failed")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("img", { name: "Playground — failed on lane 1" })).toBeInTheDocument();
  });
});
