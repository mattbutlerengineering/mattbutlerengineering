import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { GuestDetailsForm } from "./GuestDetailsForm.js";
import enUS from "../../i18n/catalogs/en-US.json";
import { GUEST_NOTES_MAX_LENGTH, type TimeSlot } from "@mbe/types";

const slot: TimeSlot = {
  time: "2025-01-01T18:00:00.000Z",
  available: true,
};

describe("GuestDetailsForm Special Requests accessibility", () => {
  it("points the over-limit Special Requests textarea at the character counter", () => {
    render(
      <GuestDetailsForm
        slot={slot}
        hold={null}
        date="2025-01-01"
        partySize={2}
        isLoading={false}
        error={null}
        onSubmit={vi.fn()}
        api={{ publicVenue: { recognizeGuest: vi.fn() } } as never}
      />
    );

    const notes = screen.getByLabelText(enUS.bookingWidget.specialRequests.label);
    fireEvent.change(notes, { target: { value: "x".repeat(GUEST_NOTES_MAX_LENGTH + 1500) } });

    expect(notes).toHaveAttribute("aria-invalid", "true");
    const describedBy = notes.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const describedText = describedBy!
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(describedText).toMatch(
      new RegExp(`${GUEST_NOTES_MAX_LENGTH + 1500}/${GUEST_NOTES_MAX_LENGTH}`)
    );
    expect(screen.getByRole("status")).toHaveTextContent(/over limit/i);
  });
});
