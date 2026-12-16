import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Table, WaitlistEntry } from "@mbe/types";
import { SeatDialog } from "./SeatDialog.js";

const entry = { id: "w1", guestName: "Maya", partySize: 4 } as WaitlistEntry;
const table = { id: "t12", name: "Table 12", tableNumber: "T12" } as Table;

function setup(over: Partial<React.ComponentProps<typeof SeatDialog>> = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(
    <SeatDialog
      entry={entry}
      table={table}
      isSeating={false}
      isStale={false}
      onConfirm={onConfirm}
      onClose={onClose}
      {...over}
    />
  );
  return { onConfirm, onClose };
}

describe("SeatDialog", () => {
  it("names the party, size and table in its title", () => {
    setup();
    expect(
      screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })
    ).toBeInTheDocument();
  });

  it("confirms with Seat now", async () => {
    const { onConfirm } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("cancels", async () => {
    const { onClose } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables Seat now while seating so a double tap sends nothing", () => {
    setup({ isSeating: true });
    expect(screen.getByRole("button", { name: "Seating…" })).toBeDisabled();
  });

  it("warns that the plan may be out of date when the live feed is down", () => {
    setup({ isStale: true });
    expect(screen.getByText(/may be out of date/i)).toBeInTheDocument();
  });

  it("shows no warning when live", () => {
    setup();
    expect(screen.queryByText(/may be out of date/i)).toBeNull();
  });

  describe("text them first", () => {
    const waiting = {
      id: "w1",
      guestName: "Maya",
      partySize: 4,
      guestPhone: "+15555550100",
      status: "waiting",
    } as WaitlistEntry;

    it("offers no text action when the host cannot notify", () => {
      setup({ entry: waiting });
      expect(screen.queryByRole("button", { name: "Text them first" })).toBeNull();
    });

    it("asks for confirmation before anything is sent", async () => {
      const onNotify = vi.fn();
      setup({ entry: waiting, onNotify });
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      expect(onNotify).not.toHaveBeenCalled();
      expect(
        screen.getByText("Text Maya that a table is ready? They have 5 minutes to claim it.")
      ).toBeInTheDocument();
    });

    it("sends once on Send text", async () => {
      const onNotify = vi.fn();
      setup({ entry: waiting, onNotify });
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      await userEvent.click(screen.getByRole("button", { name: "Send text" }));
      expect(onNotify).toHaveBeenCalledTimes(1);
    });

    it("backs out of the confirm step without sending", async () => {
      const onNotify = vi.fn();
      setup({ entry: waiting, onNotify });
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      await userEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(onNotify).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Seat now" })).toBeInTheDocument();
    });

    it("never texts when Seat now is chosen", async () => {
      const onNotify = vi.fn();
      const { onConfirm } = setup({ entry: waiting, onNotify });
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onNotify).not.toHaveBeenCalled();
    });

    it("disables Send text while a request is in flight", async () => {
      setup({ entry: waiting, onNotify: vi.fn(), isNotifying: true });
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      expect(screen.getByRole("button", { name: "Texting…" })).toBeDisabled();
    });

    it("offers only Seat now for an already texted party", () => {
      setup({ entry: { ...waiting, status: "notified" } as WaitlistEntry, onNotify: vi.fn() });
      expect(screen.queryByRole("button", { name: "Text them first" })).toBeNull();
      expect(screen.getByRole("button", { name: "Seat now" })).toBeInTheDocument();
    });

    it("disables the text action with a reason when there is no phone number", () => {
      setup({ entry: { ...waiting, guestPhone: "  " } as WaitlistEntry, onNotify: vi.fn() });
      const button = screen.getByRole("button", { name: "Text them first" });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(/No phone number on file/);
      expect(screen.getByRole("button", { name: "Seat now" })).toBeEnabled();
    });

    it("shows the failure and keeps the dialog open for a retry", async () => {
      setup({ entry: waiting, onNotify: vi.fn(), notifyError: "Maya was not texted. Try again." });
      expect(screen.getByText("Maya was not texted. Try again.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      expect(screen.getByRole("button", { name: "Send text" })).toBeEnabled();
    });
  });
});
