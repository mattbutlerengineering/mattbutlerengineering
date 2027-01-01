import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { ReservationBlock } from "./ReservationBlock.js";
import type { Reservation } from "@mbe/types";

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res-1",
    date: "2026-05-14",
    startTime: "2026-05-14T18:00:00.000Z",
    endTime: "2026-05-14T20:00:00.000Z",
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Jane Doe",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "table-1",
    venueId: null,
    createdAt: "2026-05-14T10:00:00.000Z",
    updatedAt: "2026-05-14T10:00:00.000Z",
    ...overrides,
  };
}

const defaultStyle = { left: 100, width: 200 };

describe("ReservationBlock", () => {
  it("renders guest name and labelled party size", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
    expect(screen.getByText("Jane Doe")).toBeDefined();
    expect(screen.getByText(/4 guests · /)).toBeDefined();
  });

  it("uses singular guest wording for a party of one", () => {
    render(
      <ReservationBlock reservation={makeReservation({ partySize: 1 })} style={defaultStyle} />
    );
    expect(screen.getByText(/1 guest · /)).toBeDefined();
  });

  it("tags an override booking and speaks its reason", () => {
    render(
      <ReservationBlock
        reservation={makeReservation({ overrideReason: "Regulars, kitchen agreed" })}
        style={defaultStyle}
      />
    );
    expect(screen.getByText("Override")).toBeDefined();
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain(
      "Override: Regulars, kitchen agreed"
    );
  });

  it("shows an RSVP chip with the IN count against the party size when an invite exists", () => {
    render(
      <ReservationBlock
        reservation={makeReservation({ partySize: 6, inviteRsvp: { in: 3, partySize: 6 } })}
        style={defaultStyle}
      />
    );
    expect(screen.getByTestId("invite-rsvp-chip").textContent).toBe("3 of 6 in");
  });

  it("renders no RSVP chip without an invite", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
    expect(screen.queryByTestId("invite-rsvp-chip")).toBeNull();
  });

  it.each([
    ["PENDING", "Pending"],
    ["NO_SHOW", "No Show"],
    ["CANCELLED", "Cancelled"],
    ["COMPLETED", "Completed"],
  ] as const)("shows a visible %s word so status is not colour-only", (status, word) => {
    render(<ReservationBlock reservation={makeReservation({ status })} style={defaultStyle} />);
    const cue = screen.getByTestId("reservation-block-status-word");
    expect(cue.textContent).toBe(word);
    // WCAG 2.5.3: the accessible name opens with what is on screen.
    // ...and says the status once: the visible word, not a trailing repeat.
    expect(screen.getByRole("button").getAttribute("aria-label")).toMatch(
      new RegExp(`^Jane Doe ${word} 4 guests · \\d{1,2}:\\d{2} [AP]M$`)
    );
  });

  it.each(["CONFIRMED"] as const)("shows no status word for %s", (status) => {
    render(<ReservationBlock reservation={makeReservation({ status })} style={defaultStyle} />);
    expect(screen.queryByTestId("reservation-block-status-word")).toBeNull();
  });

  it("shows no Override tag on an ordinary booking", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
    expect(screen.queryByText("Override")).toBeNull();
  });

  it("renders fallback text when guest name is null", () => {
    render(
      <ReservationBlock reservation={makeReservation({ guestName: null })} style={defaultStyle} />
    );
    expect(screen.getByText("Guest")).toBeDefined();
  });

  it("applies PENDING status class", () => {
    render(
      <ReservationBlock reservation={makeReservation({ status: "PENDING" })} style={defaultStyle} />
    );
    const button = screen.getByRole("button");
    expect(button.className).toContain("statusPending");
  });

  it("applies CONFIRMED status class", () => {
    render(
      <ReservationBlock
        reservation={makeReservation({ status: "CONFIRMED" })}
        style={defaultStyle}
      />
    );
    const button = screen.getByRole("button");
    expect(button.className).toContain("statusConfirmed");
  });

  it("applies CANCELLED status class", () => {
    render(
      <ReservationBlock
        reservation={makeReservation({ status: "CANCELLED" })}
        style={defaultStyle}
      />
    );
    const button = screen.getByRole("button");
    expect(button.className).toContain("statusCancelled");
  });

  it("applies COMPLETED status class", () => {
    render(
      <ReservationBlock
        reservation={makeReservation({ status: "COMPLETED" })}
        style={defaultStyle}
      />
    );
    const button = screen.getByRole("button");
    expect(button.className).toContain("statusCompleted");
  });

  it("applies NO_SHOW status class", () => {
    render(
      <ReservationBlock reservation={makeReservation({ status: "NO_SHOW" })} style={defaultStyle} />
    );
    const button = screen.getByRole("button");
    expect(button.className).toContain("statusNoShow");
  });

  it("is passed by Tab when another block already stands for the booking (#14299)", () => {
    const block = (isRepeat: boolean) => (
      <ReservationBlock reservation={makeReservation()} style={defaultStyle} isRepeat={isRepeat} />
    );
    const { rerender } = render(block(false));
    expect(screen.getByRole("button").tabIndex).toBe(0);
    rerender(block(true));
    expect(screen.getByRole("button").tabIndex).toBe(-1);
  });

  it("fires click handler when clicked", () => {
    const handleClick = vi.fn();
    render(
      <ReservationBlock
        reservation={makeReservation()}
        style={defaultStyle}
        onClick={handleClick}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    expect(handleClick).toHaveBeenCalledOnce();
  });

  it("applies selected class when isSelected is true", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} isSelected />);
    const button = screen.getByRole("button");
    expect(button.className).toContain("blockSelected");
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  it("does not apply selected class when isSelected is false", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
    const button = screen.getByRole("button");
    expect(button.className).not.toContain("blockSelected");
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  it("applies focused class when isFocused is true", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} isFocused />);
    const button = screen.getByRole("button");
    expect(button.className).toContain("blockFocused");
  });

  it("sets inline style from style prop", () => {
    render(<ReservationBlock reservation={makeReservation()} style={{ left: 50, width: 300 }} />);
    const button = screen.getByRole("button");
    expect(button.style.left).toBe("50px");
    expect(button.style.width).toBe("300px");
  });

  it("sets accessible title with guest name, party size, and time", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
    const button = screen.getByRole("button");
    expect(button.title).toContain("Jane Doe");
    expect(button.title).toContain("4 guests");
  });

  it("sets aria-label with reservation details", () => {
    render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
    const button = screen.getByRole("button");
    const label = button.getAttribute("aria-label") ?? "";
    expect(label).toContain("Jane Doe");
    expect(label).toContain("4 guests");
    expect(label).toContain("confirmed");
  });

  it("does not re-render when props are unchanged (React.memo)", () => {
    // Track how many times the component body actually reads `reservation.id` (used in
    // its JSX). React.memo bailout skips the function body entirely, so this only
    // increments on a real render — a Profiler's onRender fires on every parent commit
    // regardless of memo bailout, so it can't detect this.
    let renderCount = 0;
    const reservation = makeReservation();
    Object.defineProperty(reservation, "id", {
      get() {
        renderCount++;
        return "res-1";
      },
    });

    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button
            data-testid="force-rerender"
            data-tick={tick}
            onClick={() => setTick((n) => n + 1)}
          >
            rerender parent
          </button>
          <ReservationBlock reservation={reservation} style={defaultStyle} />
        </>
      );
    }

    render(<Harness />);
    expect(renderCount).toBeGreaterThan(0);
    const countAfterMount = renderCount;

    fireEvent.click(screen.getByTestId("force-rerender"));

    expect(renderCount).toBe(countAfterMount);
  });

  describe("seated mark (ux.md Screen 2)", () => {
    it("shows the success LED before the name and ends the accessible name with ', seated'", () => {
      render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} isSeated />);
      const button = screen.getByRole("button");
      const led = button.querySelector(".seatedLed");
      expect(led).not.toBeNull();
      expect(led).toHaveAttribute("aria-hidden", "true");
      // The LED precedes the name in reading order.
      const name = screen.getByText("Jane Doe");
      expect(led!.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(button.getAttribute("aria-label")).toMatch(/confirmed, seated$/);
    });

    it("renders no LED and no suffix when not seated", () => {
      render(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
      const button = screen.getByRole("button");
      expect(button.querySelector(".seatedLed")).toBeNull();
      expect(button.getAttribute("aria-label")).toMatch(/confirmed$/);
    });

    it("re-renders when isSeated flips (memo comparator sees it)", () => {
      let renderCount = 0;
      const reservation = makeReservation();
      Object.defineProperty(reservation, "id", {
        get() {
          renderCount++;
          return "res-1";
        },
      });

      function Harness() {
        const [seated, setSeated] = useState(false);
        return (
          <>
            <button data-testid="seat" onClick={() => setSeated(true)}>
              seat
            </button>
            <ReservationBlock reservation={reservation} style={defaultStyle} isSeated={seated} />
          </>
        );
      }

      render(<Harness />);
      const countAfterMount = renderCount;
      fireEvent.click(screen.getByTestId("seat"));
      expect(renderCount).toBeGreaterThan(countAfterMount);
      expect(screen.getByRole("button", { name: /seated$/ })).toBeInTheDocument();
    });
  });

  describe("returning guest visit count", () => {
    it("counts tonight on top of the guest's past visits (#14515)", () => {
      render(
        <ReservationBlock
          reservation={makeReservation({ guest: { visitCount: 2, communicationPreference: null } })}
          style={defaultStyle}
        />
      );
      expect(screen.getByText(/3rd visit/)).toBeDefined();
    });

    it("does not show visit count when guest is null", () => {
      render(
        <ReservationBlock reservation={makeReservation({ guest: null })} style={defaultStyle} />
      );
      expect(screen.queryByText(/visit/)).toBeNull();
    });

    it("shows no visit number on a first visit", () => {
      render(
        <ReservationBlock
          reservation={makeReservation({ guest: { visitCount: 0, communicationPreference: null } })}
          style={defaultStyle}
        />
      );
      expect(screen.queryByText(/visit/)).toBeNull();
    });
  });

  describe("label in name (WCAG 2.5.3)", () => {
    it("starts the accessible name with the visible words", () => {
      render(
        <main>
          <ReservationBlock reservation={makeReservation()} style={defaultStyle} />
        </main>
      );
      expect(screen.getByRole("button")).toHaveAccessibleName(
        /^Jane Doe 4 guests · \d{1,2}:\d{2} [AP]M, confirmed$/
      );
    });

    it("separates the status word from the party count in the visible text", () => {
      render(
        <ReservationBlock
          reservation={makeReservation({ status: "PENDING" })}
          style={defaultStyle}
        />
      );
      expect(screen.getByRole("button").textContent).toMatch(/Pending 4 guests · /);
    });

    it("keeps the visit ordinal, RSVP chip and Override tag in on-screen order", () => {
      render(
        <main>
          <ReservationBlock
            reservation={makeReservation({
              partySize: 4,
              guest: { visitCount: 2, communicationPreference: null },
              inviteRsvp: { in: 3, partySize: 4 },
              overrideReason: "Regulars, kitchen agreed",
            })}
            style={defaultStyle}
          />
        </main>
      );
      expect(screen.getByRole("button")).toHaveAccessibleName(
        /^Jane Doe 4 guests · \d{1,2}:\d{2} [AP]M · 3rd visit 3 of 4 in Override, confirmed, .*Override: Regulars, kitchen agreed$/
      );
    });
  });

  describe("guest signal badge", () => {
    const badge = { minutes: 15, eta: "2026-05-14T18:15:00.000Z", held: true };

    it("shows an amber +15 · ETA badge as a status region with an accessible name", () => {
      render(
        <ReservationBlock
          reservation={makeReservation()}
          style={defaultStyle}
          guestSignalBadge={badge}
        />
      );
      const status = screen.getByRole("status", { name: /Running 15 min late, expected at/ });
      expect(status.textContent).toMatch(/^\+15 · ETA /);
      expect(status.className).toContain("chip");
    });

    it("speaks the late signal on the block itself", () => {
      render(
        <ReservationBlock
          reservation={makeReservation()}
          style={defaultStyle}
          guestSignalBadge={badge}
        />
      );
      expect(screen.getByRole("button").getAttribute("aria-label")).toContain(
        "Running 15 min late"
      );
    });

    it("says the ETA has passed once the table is no longer held", () => {
      render(
        <ReservationBlock
          reservation={makeReservation()}
          style={defaultStyle}
          guestSignalBadge={{ ...badge, held: false }}
        />
      );
      expect(screen.getByRole("status").getAttribute("aria-label")).toContain("ETA has passed");
    });

    it("shows no badge without a signal or after it cleared", () => {
      const { rerender } = render(
        <ReservationBlock
          reservation={makeReservation()}
          style={defaultStyle}
          guestSignalBadge={badge}
        />
      );
      expect(screen.queryByRole("status")).not.toBeNull();
      rerender(<ReservationBlock reservation={makeReservation()} style={defaultStyle} />);
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.getByRole("button").getAttribute("aria-label")).not.toContain("late");
    });
  });
});
