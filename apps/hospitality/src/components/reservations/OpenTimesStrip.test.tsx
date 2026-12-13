import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { TimeSlot } from "@mbe/types";
import { OpenTimesStrip, nearestOpenSlots } from "./OpenTimesStrip.js";

function slot(hhmm: string): TimeSlot {
  return { time: new Date(`2026-04-10T${hhmm}:00`).toISOString(), available: true };
}

const EVENING = ["17:00", "17:30", "18:00", "18:30", "19:15", "20:00", "20:30", "21:00", "21:30"];

describe("nearestOpenSlots", () => {
  const slots = EVENING.map(slot);

  it("keeps the closest times to the requested one, in clock order", () => {
    const out = nearestOpenSlots(slots, "19:00", undefined, 3);
    expect(out.map((s) => s.time)).toEqual(
      [slot("18:00"), slot("18:30"), slot("19:15")].map((s) => s.time)
    );
  });

  it("returns everything in clock order when no time is requested", () => {
    expect(nearestOpenSlots(slots, "", undefined, 3)).toHaveLength(9);
  });

  it("returns an empty list for a day with no open times", () => {
    expect(nearestOpenSlots([], "19:00", undefined, 6)).toEqual([]);
  });
});

describe("OpenTimesStrip", () => {
  const base = { partySize: 6, onPick: vi.fn() };

  it("shows only the closest times and labels them when the requested time is not open", () => {
    render(<OpenTimesStrip {...base} slots={EVENING.map(slot)} selectedTime="19:00" />);
    expect(screen.getByRole("group", { name: /closest open times/i })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(6);
    expect(screen.getByRole("button", { name: /7:15/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /5:00/ })).toBeNull();
  });

  it("keeps the plain label when the requested time is open", () => {
    render(<OpenTimesStrip {...base} slots={EVENING.map(slot)} selectedTime="19:15" />);
    expect(screen.getByRole("group", { name: /^open times$/i })).toBeInTheDocument();
  });

  it("says so on a day with no availability", () => {
    render(<OpenTimesStrip {...base} slots={[]} selectedTime="19:00" />);
    expect(screen.getByText(/no open times for 6 guests/i)).toBeInTheDocument();
  });
});
