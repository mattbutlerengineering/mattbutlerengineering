import { describe, it, expect, vi } from "vitest";
import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TimeSlot } from "@mbe/types";
import { OpenTimesStrip, nearestOpenSlots, useNearestOpenSlots } from "./OpenTimesStrip.js";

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

  it("measures distance across midnight on a service day that crosses it", () => {
    const night = [
      slot("22:00"),
      slot("22:30"),
      slot("23:00"),
      slot("23:30"),
      ...["00:00", "00:30", "01:00", "01:30", "02:00"].map((t) => ({
        time: new Date(`2026-04-11T${t}:00`).toISOString(),
        available: true,
      })),
    ];
    const out = nearestOpenSlots(night, "01:30", undefined, 6);
    expect(out.map((s) => s.time)).toEqual(
      [night[3], night[4], night[5], night[6], night[7], night[8]].map((s) => s?.time)
    );
  });
});

describe("useNearestOpenSlots", () => {
  it("keeps the same array reference across re-renders when its inputs are unchanged", () => {
    const slots = EVENING.map(slot);
    const { result, rerender } = renderHook(
      ({ selectedTime }: { selectedTime: string }) =>
        useNearestOpenSlots(slots, selectedTime, undefined),
      { initialProps: { selectedTime: "19:00" } }
    );
    const first = result.current;
    rerender({ selectedTime: "19:00" });
    expect(result.current).toBe(first);
  });

  it("recomputes when the requested time changes", () => {
    const slots = EVENING.map(slot);
    const { result, rerender } = renderHook(
      ({ selectedTime }: { selectedTime: string }) =>
        useNearestOpenSlots(slots, selectedTime, undefined),
      { initialProps: { selectedTime: "19:00" } }
    );
    const first = result.current;
    rerender({ selectedTime: "20:00" });
    expect(result.current).not.toBe(first);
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

  it("fills only the time when a time is tapped", async () => {
    const onPick = vi.fn();
    render(
      <OpenTimesStrip {...base} onPick={onPick} slots={EVENING.map(slot)} selectedTime="19:00" />
    );
    await userEvent.click(screen.getByRole("button", { name: /7:15/ }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith("19:15");
  });

  it("says so on a day with no availability", () => {
    render(<OpenTimesStrip {...base} slots={[]} selectedTime="19:00" />);
    expect(screen.getByText(/no open times for 6 guests/i)).toBeInTheDocument();
  });
});
