import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Table, WaitlistEntry } from "@mbe/types";
import { SeatAtControl } from "./SeatAtControl.js";

function table(id: string, name: string, capacity: number, over: Partial<Table> = {}): Table {
  return {
    id,
    name,
    tableNumber: name,
    capacity,
    minCovers: 1,
    maxCovers: capacity,
    status: "AVAILABLE",
    isActive: true,
    ...over,
  } as Table;
}
// jsdom does not implement scrollIntoView
window.HTMLElement.prototype.scrollIntoView = vi.fn();

const entry = { id: "w1", guestName: "Maya", partySize: 4 } as WaitlistEntry;

describe("SeatAtControl", () => {
  it("lists tables that fit, smallest first, with name and capacity", async () => {
    const user = userEvent.setup();
    render(
      <SeatAtControl
        entry={entry}
        tables={[table("a", "T7", 6), table("b", "T12", 4), table("c", "T3", 2)]}
        onChoose={vi.fn()}
      />
    );
    await user.click(screen.getByRole("combobox", { name: /seat maya/i }));
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["T12 (seats 4)", "T7 (seats 6)"]);
  });

  it("chooses a table through the keyboard", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<SeatAtControl entry={entry} tables={[table("b", "T12", 4)]} onChoose={onChoose} />);
    screen.getByRole("combobox").focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Enter}");
    expect(onChoose).toHaveBeenCalledWith(entry, expect.objectContaining({ id: "b" }));
  });

  it("is disabled with a reason when no table fits", async () => {
    render(
      <SeatAtControl
        entry={{ ...entry, partySize: 9 }}
        tables={[table("b", "T12", 4)]}
        onChoose={vi.fn()}
      />
    );
    expect(screen.getByRole("combobox")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("No table fits a party of 9.")).toBeInTheDocument();
  });
});
