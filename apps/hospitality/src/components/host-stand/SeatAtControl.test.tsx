import { beforeAll, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Table, WaitlistEntry } from "@mbe/types";
import { SeatAtControl } from "./SeatAtControl.js";

function table(id: string, capacity: number, status: Table["status"] = "AVAILABLE"): Table {
  return {
    id,
    capacity,
    minCovers: null,
    maxCovers: null,
    status,
    isActive: true,
    name: `Table ${id}`,
    tableNumber: id,
  } as unknown as Table;
}
const maya = { id: "w1", guestName: "Maya", partySize: 4 } as WaitlistEntry;

describe("SeatAtControl", () => {
  beforeAll(() => {
    // jsdom has no layout; the Select scrolls its active option into view.
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("lists only fitting tables, smallest first, with name and capacity", async () => {
    render(
      <SeatAtControl
        entry={maya}
        tables={[table("T6", 6), table("T2", 2), table("T4", 4), table("T8", 8, "OCCUPIED")]}
        onChoose={vi.fn()}
      />
    );
    await userEvent.click(screen.getByRole("combobox", { name: /Seat Maya, party of 4/ }));
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["T4, seats 4", "T6, seats 6"]);
  });

  it("hands the chosen table to onChoose", async () => {
    const onChoose = vi.fn();
    render(<SeatAtControl entry={maya} tables={[table("T4", 4)]} onChoose={onChoose} />);
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(screen.getByRole("option", { name: "T4, seats 4" }));
    expect(onChoose).toHaveBeenCalledWith(maya, expect.objectContaining({ id: "T4" }));
  });

  it("is disabled with the reason as its accessible name when no table fits", () => {
    render(<SeatAtControl entry={maya} tables={[table("T2", 2)]} onChoose={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "No table fits a party of 4." })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });
});
