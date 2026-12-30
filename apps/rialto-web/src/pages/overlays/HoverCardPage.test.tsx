import { afterEach, describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HoverCardPage } from "./HoverCardPage";

const HOVER_CARD_OPEN_DELAY_MS = 400;

describe("HoverCardPage contrast", () => {
  it("does not use --rialto-accent as a text colour (3.15:1 on surface in light theme)", () => {
    render(<HoverCardPage />);
    const trigger = screen.getAllByText("Charles Leclerc")[0] as HTMLElement;
    expect(trigger.style.color).not.toBe("var(--rialto-accent)");
  });
});

describe("HoverCardPage keyboard", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tabs to the profile and lap-time triggers and opens each card on focus", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<HoverCardPage />);

    const profile = screen.getAllByText("Charles Leclerc")[0]!;
    const lap = screen.getByText("1:25.410");
    const top = screen.getByRole("button", { name: "Top placement" });
    expect(profile.tabIndex).toBe(0);
    expect(lap.tabIndex).toBe(0);

    act(() => {
      profile.focus();
    });
    expect(profile).toHaveFocus();
    act(() => {
      vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY_MS);
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.tab();
    expect(top).toHaveFocus();

    act(() => {
      lap.focus();
    });
    act(() => {
      vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY_MS);
    });
    expect(screen.getByText("Lap 14 — Sector Breakdown")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    // The card leaves the page only once its closing animation ends.
    await waitFor(() =>
      expect(screen.queryByText("Lap 14 — Sector Breakdown")).not.toBeInTheDocument()
    );
    expect(lap).toHaveFocus();
  });
});
