import { beforeAll, describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Reservation, Table, WaitlistEntry } from "@mbe/types";
import { HostStandPanel } from "./HostStandPanel.js";

vi.mock("../../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    timeZone: "UTC",
    formatTime: (iso: string) => `T${iso.slice(11, 16)}`,
  }),
}));

const NOW = new Date("2026-12-15T18:00:00Z");

function entry(over: Partial<WaitlistEntry>): WaitlistEntry {
  return {
    id: "w1",
    venueId: "v1",
    partySize: 2,
    guestName: "Ada",
    guestPhone: "555",
    position: 1,
    estimatedWaitMinutes: 15,
    status: "waiting",
    notifiedAt: null,
    expiresAt: null,
    createdAt: "2026-12-15T17:50:00Z",
    updatedAt: "2026-12-15T17:50:00Z",
    ...over,
  };
}

function res(over: Partial<Reservation>): Reservation {
  return {
    id: "r1",
    date: "2026-12-15",
    startTime: "2026-12-15T18:30:00Z",
    endTime: "2026-12-15T20:00:00Z",
    partySize: 4,
    status: "CONFIRMED",
    guestName: "Grace",
    ...over,
  } as Reservation;
}

describe("HostStandPanel", () => {
  beforeAll(() => {
    // jsdom has no layout; the Select scrolls its active option into view.
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("lists waiting and notified entries, drops terminal ones", () => {
    render(
      <HostStandPanel
        now={NOW}
        waitlist={[
          entry({ id: "a", guestName: "Ada" }),
          entry({ id: "b", guestName: "Bo", status: "notified", position: 2 }),
          entry({ id: "c", guestName: "Cy", status: "seated", position: 3 }),
          entry({ id: "d", guestName: "Di", status: "cancelled", position: 4 }),
          entry({ id: "e", guestName: "Ed", status: "expired", position: 5 }),
        ]}
        reservations={[]}
      />
    );
    const list = screen.getByTestId("host-stand-waitlist");
    expect(within(list).getByText("Ada")).toBeTruthy();
    expect(within(list).getByText("Bo")).toBeTruthy();
    expect(within(list).queryByText("Cy")).toBeNull();
    expect(within(list).queryByText("Di")).toBeNull();
    expect(within(list).queryByText("Ed")).toBeNull();
  });

  it("shows only confirmed or pending arrivals within the next 90 minutes", () => {
    render(
      <HostStandPanel
        now={NOW}
        waitlist={[]}
        reservations={[
          res({ id: "1", guestName: "Soon", startTime: "2026-12-15T18:30:00Z" }),
          res({
            id: "2",
            guestName: "Pending",
            status: "PENDING",
            startTime: "2026-12-15T19:29:00Z",
          }),
          res({ id: "3", guestName: "TooLate", startTime: "2026-12-15T19:31:00Z" }),
          res({ id: "4", guestName: "Past", startTime: "2026-12-15T17:00:00Z" }),
          res({ id: "5", guestName: "Cancelled", status: "CANCELLED" }),
          res({ id: "6", guestName: "NoShow", status: "NO_SHOW" }),
        ]}
      />
    );
    const list = screen.getByTestId("host-stand-arrivals");
    expect(within(list).getByText("Soon")).toBeTruthy();
    expect(within(list).getByText("T18:30")).toBeTruthy();
    expect(within(list).getByText("Pending")).toBeTruthy();
    for (const name of ["TooLate", "Past", "Cancelled", "NoShow"]) {
      expect(within(list).queryByText(name)).toBeNull();
    }
  });

  it("shows calm empty sentences for both lists", () => {
    render(<HostStandPanel now={NOW} waitlist={[]} reservations={[]} />);
    expect(screen.getByText("Nobody waiting")).toBeTruthy();
    expect(screen.getByText("No arrivals in the next 90 minutes")).toBeTruthy();
  });

  it("pluralises the party size", () => {
    render(
      <HostStandPanel
        now={NOW}
        waitlist={[
          entry({ partySize: 1 }),
          entry({ id: "x", partySize: 5, guestName: "Z", position: 2 }),
        ]}
        reservations={[]}
      />
    );
    expect(screen.getByText("1 in party")).toBeTruthy();
    expect(screen.getByText("5 in party")).toBeTruthy();
  });

  it("starts a seat drag from a waitlist row, not from an arrival", () => {
    const onSeatDragStart = vi.fn();
    render(
      <HostStandPanel
        now={NOW}
        waitlist={[entry({ id: "a", guestName: "Ada" })]}
        reservations={[res({ id: "r1", guestName: "Grace" })]}
        onSeatDragStart={onSeatDragStart}
      />
    );
    fireEvent.pointerDown(screen.getByText("Grace"));
    expect(onSeatDragStart).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText("Ada"));
    expect(onSeatDragStart).toHaveBeenCalledTimes(1);
    expect(onSeatDragStart.mock.calls[0]![0]).toMatchObject({ id: "a" });
  });

  it("rows are not draggable when no drag handler is given", () => {
    render(<HostStandPanel now={NOW} waitlist={[entry({ id: "a" })]} reservations={[]} />);
    expect(screen.getByTestId("host-stand-waitlist").querySelector("[data-seat-drag]")).toBeNull();
  });
  describe("keyboard and arrival seating", () => {
    const t4 = {
      id: "t4",
      name: "Table 4",
      tableNumber: "T4",
      capacity: 4,
      minCovers: null,
      maxCovers: null,
      status: "AVAILABLE",
      isActive: true,
    } as unknown as Table;
    const busy = { ...t4, id: "t9", tableNumber: "T9", status: "OCCUPIED" } as Table;

    it("gives each waiting row a Seat at control, and none without a waitlist", () => {
      const { rerender } = render(
        <HostStandPanel
          now={NOW}
          waitlist={[entry({ id: "a", partySize: 4 })]}
          reservations={[]}
          seatTables={[t4]}
          onSeatAt={vi.fn()}
        />
      );
      expect(screen.getByRole("combobox", { name: /Seat Ada, party of 4/ })).toBeTruthy();
      rerender(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[]}
          seatTables={[t4]}
          onSeatAt={vi.fn()}
        />
      );
      expect(screen.queryByRole("combobox")).toBeNull();
    });

    it("picks a party up with Space on the focused row, not from the control inside it", () => {
      const onPickUp = vi.fn();
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[entry({ id: "a" })]}
          reservations={[]}
          seatTables={[t4]}
          onSeatAt={vi.fn()}
          onPickUp={onPickUp}
        />
      );
      const row = screen.getByTestId("host-stand-waitlist-row-a");
      fireEvent.keyDown(screen.getByRole("combobox"), { key: " " });
      expect(onPickUp).not.toHaveBeenCalled();
      fireEvent.keyDown(row, { key: " " });
      expect(onPickUp).toHaveBeenCalledTimes(1);
      expect(onPickUp.mock.calls[0]![0]).toMatchObject({ id: "a" });
    });

    it("shows Seat on an arrival only when its table can take the party", async () => {
      const onSeatArrival = vi.fn();
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[
            res({ id: "ok", guestName: "Grace", tableId: "t4" }),
            res({ id: "no", guestName: "Hopper", tableId: "t9" }),
          ]}
          venueTables={[t4, busy]}
          onSeatArrival={onSeatArrival}
        />
      );
      expect(screen.queryByRole("button", { name: "Seat Hopper at T9" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Seat Grace at T4" }));
      expect(onSeatArrival).toHaveBeenCalledWith(expect.objectContaining({ id: "ok" }), t4);
    });
  });
});
