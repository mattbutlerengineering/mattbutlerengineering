import { describe, it, expect, vi } from "vitest";
import { cleanup, render, screen, within, fireEvent } from "@testing-library/react";
import type { Reservation, Table, WaitlistEntry } from "@mbe/types";
import { HostStandPanel } from "./HostStandPanel.js";

vi.mock("../../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    timeZone: "UTC",
    formatTime: (iso: string) => `T${iso.slice(11, 16)}`,
  }),
}));

// jsdom does not implement scrollIntoView
window.HTMLElement.prototype.scrollIntoView = vi.fn();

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

  describe("a party whose start time has passed (#14287)", () => {
    const lateAt = (
      startTime: string,
      status: Table["status"],
      updatedAt = "2026-12-15T17:58:00Z",
      others: Reservation[] = []
    ) =>
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[
            res({ startTime, endTime: "2026-12-15T19:45:00Z", guestName: "Late", tableId: "t1" }),
            ...others,
          ]}
          tables={[{ id: "t1", status, updatedAt } as Table]}
          onSeatArrival={vi.fn()}
        />
      );

    const partyBefore = res({
      id: "before",
      startTime: "2026-12-15T16:15:00Z",
      endTime: "2026-12-15T17:59:00Z",
      guestName: "Before",
      tableId: "t1",
    });

    it("stays listed with its Seat button while its table is free", () => {
      lateAt("2026-12-15T17:59:00Z", "AVAILABLE");
      expect(screen.getByText("Late")).toBeTruthy();
      expect(screen.getByRole("button", { name: /seat/i })).toBeTruthy();
    });

    it("leaves the list once it is seated", () => {
      lateAt("2026-12-15T17:59:00Z", "OCCUPIED");
      expect(screen.queryByText("Late")).toBeNull();
    });

    it.each([
      ["party", partyBefore],
      ["joined party", { ...partyBefore, tableId: "t0", combinedTableIds: ["t0", "t1"] }],
      ["finished party", { ...partyBefore, status: "COMPLETED" as const }],
    ])("stays listed while the %s before it still has the table", (_, before) => {
      lateAt("2026-12-15T17:59:00Z", "OCCUPIED", "2026-12-15T16:20:00Z", [before]);
      expect(screen.getByText("Late")).toBeTruthy();
    });

    it.each([
      ["with nobody booked before it", []],
      ["after the party before it left", [partyBefore]],
    ])("leaves the list when seated well ahead of its time, %s", (_, others) => {
      lateAt("2026-12-15T17:59:00Z", "OCCUPIED", "2026-12-15T17:35:00Z", others);
      expect(screen.queryByText("Late")).toBeNull();
    });

    it("stays listed while the history shows another party at its table (#14828)", () => {
      // Seated so late that the table was taken nearest to this booking's own start.
      const staying = { ...partyBefore, seatedTableIds: ["t1"] };
      lateAt("2026-12-15T17:59:00Z", "OCCUPIED", "2026-12-15T17:55:00Z", [staying]);
      expect(screen.getByText("Late")).toBeTruthy();
    });

    it("leaves the list after 45 minutes", () => {
      lateAt("2026-12-15T17:14:00Z", "AVAILABLE");
      expect(screen.queryByText("Late")).toBeNull();
    });
  });

  describe("who counts as still to arrive (#14361)", () => {
    const listed = (party: Partial<Reservation>, status: Table["status"], updatedAt: string) => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[res({ guestName: "Ivy", tableId: "t1", ...party })]}
          tables={[{ id: "t1", status, updatedAt } as Table]}
          onSeatArrival={vi.fn()}
        />
      );
      return screen.queryByText("Ivy") !== null;
    };
    const early = { startTime: "2026-12-15T18:10:00Z" };

    it("drops a party seated a few minutes before its time", () => {
      expect(listed(early, "OCCUPIED", "2026-12-15T17:59:00Z")).toBe(false);
    });

    it("drops a party seated 40 minutes before its time, not one whose table others have (#14427)", () => {
      const ahead = { startTime: "2026-12-15T18:40:00Z" };
      expect(listed({ ...ahead, seatedTableIds: ["t1"] }, "OCCUPIED", "2026-12-15T17:59:00Z")).toBe(
        false
      );
      cleanup();
      expect(listed(ahead, "OCCUPIED", "2026-12-15T17:59:00Z")).toBe(true);
    });

    it("keeps one due soon while its table is free", () => {
      expect(listed(early, "AVAILABLE", "2026-12-15T17:59:00Z")).toBe(true);
    });

    it("drops a party that has left, whose booking still runs", () => {
      const left = { startTime: "2026-12-15T17:30:00Z", leftTableIds: ["t1"] };
      expect(listed(left, "AVAILABLE", "2026-12-15T17:59:00Z")).toBe(false);
      cleanup();
      // Seated early, and gone before its time.
      expect(listed({ ...early, leftTableIds: ["t1"] }, "AVAILABLE", "2026-12-15T17:59:00Z")).toBe(
        false
      );
    });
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

  it("does not re-filter/sort waitlist or reservations when an unrelated prop changes", () => {
    const waitlist = [entry({ id: "a" })];
    const reservations = [res({ id: "1" })];
    let waitlistFilterCalls = 0;
    let reservationsFilterCalls = 0;
    const originalFilter = Array.prototype.filter;
    const spy = vi.spyOn(Array.prototype, "filter").mockImplementation(function (
      this: unknown[],
      ...args: Parameters<typeof originalFilter>
    ) {
      if (this === waitlist) waitlistFilterCalls++;
      if (this === reservations) reservationsFilterCalls++;
      return originalFilter.apply(this, args);
    });
    try {
      const { rerender } = render(
        <HostStandPanel now={NOW} waitlist={waitlist} reservations={reservations} />
      );
      expect(waitlistFilterCalls).toBe(1);
      // Once for who is seated, once for the arrivals.
      expect(reservationsFilterCalls).toBe(2);
      // pickedEntryId changes; waitlist/reservations/now do not, so neither should recompute.
      rerender(
        <HostStandPanel
          now={NOW}
          waitlist={waitlist}
          reservations={reservations}
          pickedEntryId="a"
        />
      );
      expect(waitlistFilterCalls).toBe(1);
      expect(reservationsFilterCalls).toBe(2);
    } finally {
      spy.mockRestore();
    }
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

  it("shows the Texted state with the claim countdown on a notified row only", () => {
    render(
      <HostStandPanel
        now={NOW}
        waitlist={[
          entry({ id: "a", guestName: "Ada" }),
          entry({
            id: "b",
            guestName: "Bo",
            status: "notified",
            position: 2,
            notifiedAt: "2026-12-15T17:59:00Z",
            expiresAt: "2999-01-01T00:00:00Z",
          }),
        ]}
        reservations={[]}
      />
    );
    expect(screen.getAllByText("Texted")).toHaveLength(1);
    expect(screen.getByTestId("claim-countdown")).toBeInTheDocument();
  });

  describe("keyboard seating", () => {
    const fitting = {
      id: "t1",
      name: "T1",
      tableNumber: "T1",
      capacity: 4,
      minCovers: 1,
      maxCovers: 4,
      status: "AVAILABLE",
      isActive: true,
    } as Table;
    const occupied = { ...fitting, id: "t2", status: "OCCUPIED" } as Table;

    it("gives each waiting row a Seat at control", () => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[
            entry({ id: "a", guestName: "Ada" }),
            entry({ id: "b", guestName: "Bo", position: 2 }),
          ]}
          reservations={[]}
          tables={[fitting]}
          onSeatAt={vi.fn()}
        />
      );
      expect(screen.getAllByRole("combobox")).toHaveLength(2);
    });

    it("renders no controls when nobody is waiting", () => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[]}
          tables={[fitting]}
          onSeatAt={vi.fn()}
        />
      );
      expect(screen.queryByRole("combobox")).toBeNull();
    });

    it("picks a party up with Space on the row, but not from a control inside it", () => {
      const onPickUp = vi.fn();
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[entry({ id: "a", guestName: "Ada" })]}
          reservations={[]}
          tables={[fitting]}
          onSeatAt={vi.fn()}
          onPickUp={onPickUp}
        />
      );
      fireEvent.keyDown(screen.getByRole("combobox"), { key: " " });
      expect(onPickUp).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByTestId("waitlist-row-a"), { key: " " });
      expect(onPickUp).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    });

    it("keeps every waitlist li a plain list item and puts the named pick-up group inside it", () => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[entry({ id: "a", guestName: "Ada", partySize: 2 })]}
          reservations={[]}
          tables={[fitting]}
          onSeatAt={vi.fn()}
          onPickUp={vi.fn()}
        />
      );
      const list = screen.getByTestId("host-stand-waitlist");
      const items = Array.from(list.children);
      expect(items).toHaveLength(1);
      expect(items[0]?.tagName).toBe("LI");
      expect(items[0]?.hasAttribute("role")).toBe(false);
      expect(items[0]?.hasAttribute("tabindex")).toBe(false);
      const group = within(list).getByRole("group", { name: /ada/i });
      expect(group.parentElement).toBe(items[0]);
      expect(group.getAttribute("tabindex")).toBe("0");
      expect(group).toBe(screen.getByTestId("waitlist-row-a"));
    });

    it("shows Seat on an arrival whose table accepts a party, and seats it", () => {
      const onSeatArrival = vi.fn();
      const reservation = res({ id: "r1", tableId: "t1", guestName: "Grace" });
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[reservation]}
          tables={[fitting]}
          onSeatArrival={onSeatArrival}
        />
      );
      fireEvent.click(screen.getByRole("button", { name: /seat grace/i }));
      expect(onSeatArrival).toHaveBeenCalledWith(reservation, fitting);
    });

    it("hides Seat when the arrival's table is occupied", () => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[res({ id: "r1", tableId: "t2", guestName: "Grace" })]}
          tables={[occupied]}
          onSeatArrival={vi.fn()}
        />
      );
      expect(screen.queryByRole("button", { name: /seat grace/i })).toBeNull();
    });

    it.each([
      ["OCCUPIED", "Table T2 is taken"],
      ["DIRTY", "Table T2 isn't ready yet"],
      ["READY", "Table T2 needs marking available"],
    ] as const)("says why there is no Seat when the table is %s (#15385)", (status, reason) => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[res({ id: "r1", tableId: "t2", guestName: "Grace" })]}
          tables={[{ ...occupied, tableNumber: "T2", status }]}
          onSeatArrival={vi.fn()}
        />
      );
      expect(screen.getByText(reason)).toBeInTheDocument();
    });

    it("blames no floor plan while the tables are unknown", () => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[res({ id: "r1", tableId: "t2", guestName: "Grace" })]}
          tables={[]}
          onSeatArrival={vi.fn()}
        />
      );
      expect(screen.getByText("Grace")).toBeInTheDocument();
      expect(screen.queryByText("Its table isn't on this floor plan")).toBeNull();
    });

    it("says when the arrival's table is on another floor plan", () => {
      render(
        <HostStandPanel
          now={NOW}
          waitlist={[]}
          reservations={[res({ id: "r1", tableId: "elsewhere", guestName: "Grace" })]}
          tables={[occupied]}
          onSeatArrival={vi.fn()}
        />
      );
      expect(screen.getByText("Its table isn't on this floor plan")).toBeInTheDocument();
    });
  });
});
