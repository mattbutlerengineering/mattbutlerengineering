/**
 * Unit tests for ContextChip: names the screen the agent can see, with a toggle to stop sharing it.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextChip } from "./ContextChip";

describe("ContextChip", () => {
  it("names the open record in a labelled group", () => {
    render(<ContextChip label="Reservation #123 · Fri 7pm" active onActiveChange={() => {}} />);
    const group = screen.getByRole("group", { name: "What the agent can see" });
    expect(group).toHaveTextContent("Reservation #123 · Fri 7pm");
  });

  it("offers Stop using this screen while shared, and reports the change", async () => {
    const user = userEvent.setup();
    const onActiveChange = vi.fn();
    render(<ContextChip label="Reservation #123" active onActiveChange={onActiveChange} />);
    await user.click(screen.getByRole("button", { name: "Stop using this screen" }));
    expect(onActiveChange).toHaveBeenCalledWith(false);
  });

  it("says the screen is not shared once removed, and offers it back", async () => {
    const user = userEvent.setup();
    const onActiveChange = vi.fn();
    render(<ContextChip label="Reservation #123" active={false} onActiveChange={onActiveChange} />);
    expect(screen.getByText("Not shared with the agent")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use this screen" }));
    expect(onActiveChange).toHaveBeenCalledWith(true);
  });

  it("keeps focus on its button across the toggle", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ContextChip label="R" active onActiveChange={() => {}} />);
    await user.tab();
    expect(screen.getByRole("button")).toHaveFocus();
    rerender(<ContextChip label="R" active={false} onActiveChange={() => {}} />);
    expect(screen.getByRole("button")).toHaveFocus();
  });

  it("exposes an active cue when context is attached and removes it when off", () => {
    const { container, rerender } = render(
      <ContextChip label="Reservation #123" active onActiveChange={() => {}} />
    );
    expect(screen.getByRole("group")).toHaveAttribute("data-active", "true");
    expect(container.querySelector('[class*="activeDot"]')).not.toBeNull();

    rerender(<ContextChip label="Reservation #123" active={false} onActiveChange={() => {}} />);
    expect(screen.getByRole("group")).toHaveAttribute("data-active", "false");
    expect(container.querySelector('[class*="activeDot"]')).toBeNull();
  });
});
