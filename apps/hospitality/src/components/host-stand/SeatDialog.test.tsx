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
});
