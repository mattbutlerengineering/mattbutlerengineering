import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CancellationDetails } from "./CancellationDetails.js";

const show = (cancellationReason: string | null, cancellationNote: string | null = null) =>
  render(
    <CancellationDetails
      reservation={{ status: "CANCELLED", cancellationReason, cancellationNote }}
    />
  );

describe("CancellationDetails (#15028)", () => {
  it("shows the reason in words with the note", () => {
    show("guest_cancelled", "Flight delayed");
    const group = screen.getByRole("group", { name: "Cancellation" });
    expect(group.textContent).toContain("Guest Cancelled");
    expect(group.textContent).toContain("Flight delayed");
  });

  it("retains display of historical no_show cancellation reasons", () => {
    show("no_show");
    expect(screen.getByText("No Show")).toBeDefined();
  });

  it("names a closure, and a reason written in someone's own words", () => {
    show("venue_closure");
    expect(screen.getByText("Venue closed")).toBeDefined();
    show("Guest called from the road");
    expect(screen.getByText("Guest called from the road")).toBeDefined();
  });

  it("leaves out the note a closure stores, which only repeats the reason in English", () => {
    show("venue_closure", "Cancelled by the venue: closure");
    expect(screen.queryByText("Cancelled by the venue: closure")).toBeNull();
  });

  it("never shows a system code", () => {
    const { container } = show("event_deposit_failed");
    expect(container.textContent).toBe("");
  });

  it("shows nothing for a booking that still stands", () => {
    const { container } = render(
      <CancellationDetails
        reservation={{ status: "CONFIRMED", cancellationReason: "other", cancellationNote: "x" }}
      />
    );
    expect(container.textContent).toBe("");
  });
});
