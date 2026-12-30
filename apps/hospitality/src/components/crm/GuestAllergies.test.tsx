import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({ useGuest: vi.fn(), refetch: vi.fn() }));
vi.mock("../../hooks/useGuests.js", () => ({ useGuest: h.useGuest }));

import { GuestAllergies } from "./GuestAllergies.js";

describe("GuestAllergies (#15015)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("tags only what names an allergy", () => {
    h.useGuest.mockReturnValue({
      data: { dietaryRestrictions: ["Nut Allergy", "Vegan"] },
      error: null,
      refetch: h.refetch,
    });
    render(<GuestAllergies guestId="g1" />);
    expect(h.useGuest).toHaveBeenCalledWith("g1");
    expect(screen.getByText(/^Allergy: .*nut/i)).toBeDefined();
    expect(screen.queryByText(/vegan/i)).toBeNull();
  });

  it("says when the profile could not be read, so no tag does not read as no allergy", () => {
    h.useGuest.mockReturnValue({ data: undefined, error: new Error("boom"), refetch: h.refetch });
    render(<GuestAllergies guestId="g1" />);
    expect(screen.getByRole("alert")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(h.refetch).toHaveBeenCalledTimes(1);
  });

  it("says it is checking until the profile is there (#15020)", () => {
    h.useGuest.mockReturnValue({ data: undefined, isLoading: true, error: null });
    render(<GuestAllergies guestId="g1" />);
    expect(screen.getByText("Checking for allergies…")).toBeDefined();
  });

  it("shows the profile's notes, where staff also write allergies (#15025)", () => {
    h.useGuest.mockReturnValue({
      data: { dietaryRestrictions: null, notes: "Severe shellfish allergy" },
      error: null,
    });
    render(<GuestAllergies guestId="g1" />);
    expect(screen.getByRole("group", { name: "Profile Notes" }).textContent).toContain(
      "Severe shellfish allergy"
    );
  });

  it("shows the newest staff note too (#15063)", () => {
    h.useGuest.mockReturnValue({
      data: {
        dietaryRestrictions: null,
        staffNotes: [
          { text: "Hates drafts", createdBy: "u1", createdAt: "2026-11-03T18:00:00.000Z" },
        ],
      },
      error: null,
    });
    render(<GuestAllergies guestId="g1" />);
    expect(screen.getByText("Hates drafts")).toBeDefined();
  });

  it("keeps the tags while a later refresh fails", () => {
    h.useGuest.mockReturnValue({
      data: { dietaryRestrictions: ["Nut Allergy"] },
      error: new Error("boom"),
      refetch: h.refetch,
    });
    render(<GuestAllergies guestId="g1" />);
    expect(screen.getByText(/^Allergy: /)).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
