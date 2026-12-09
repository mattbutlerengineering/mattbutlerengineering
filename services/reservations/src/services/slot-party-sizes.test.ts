import { describe, it, expect } from "vitest";
import type { BookingSnapshot } from "@mbe/availability";
import { partySizeBoundsBySlot, slotKey } from "./slot-party-sizes.js";

const DATE = "2026-11-06"; // Friday, PST (UTC-8)
const NOW = new Date("2026-11-06T23:30:00Z"); // 3:30 PM PST
const at = (hhmm: string) => new Date(`${DATE}T${hhmm}:00-08:00`);

function snapshot(overrides: Partial<BookingSnapshot> = {}): BookingSnapshot {
  return {
    timezone: "America/Los_Angeles",
    config: {
      schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
      venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
      scheduleServices: [
        {
          id: "dinner",
          scheduleId: "regular",
          venueServiceId: "vs-dinner",
          opensAt: 1020, // 17:00
          lastSeatingAt: 1080, // 18:00
          closesAt: 1200, // 20:00
          seating: { version: 1, interval: 30 },
          bookingTypes: ["online", "phone"],
          weekdays: [],
          dayHours: { version: 1, sets: [] },
        },
      ],
      assignments: [
        { id: "as", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: [],
    },
    tables: [],
    reservations: [],
    holds: [],
    settings: null,
    ...overrides,
  };
}

const seatingKey = (hhmm: string) => slotKey({ start: at(hhmm), venueServiceId: "vs-dinner" });

describe("slotKey", () => {
  it("is stable for the same start and venue service, and distinguishes either changing", () => {
    const a = { start: at("17:00"), venueServiceId: "vs-dinner" };
    expect(slotKey(a)).toBe(slotKey({ ...a }));
    expect(slotKey(a)).not.toBe(slotKey({ ...a, venueServiceId: "vs-lunch" }));
    expect(slotKey(a)).not.toBe(slotKey({ ...a, start: at("17:30") }));
  });
});

describe("partySizeBoundsBySlot", () => {
  it("bounds a seating by the smallest and largest party size a table seats", () => {
    const snapshotFor = () =>
      snapshot({
        tables: [
          {
            id: "t-6",
            name: "6-top",
            capacity: 6,
            minCovers: 1,
            maxCovers: 6,
            isActive: true,
            priority: 1,
          },
        ],
      });

    const bounds = partySizeBoundsBySlot(snapshotFor, DATE, NOW);

    expect(bounds.get(seatingKey("17:00"))).toEqual({ min: 1, max: 6 });
  });

  it("caps the sizes it checks at the venue's party limit even when a table seats more", () => {
    const snapshotFor = () =>
      snapshot({
        tables: [
          {
            id: "t-6",
            name: "6-top",
            capacity: 6,
            minCovers: 1,
            maxCovers: 6,
            isActive: true,
            priority: 1,
          },
        ],
        settings: { maxPartySize: 4 },
      });

    const bounds = partySizeBoundsBySlot(snapshotFor, DATE, NOW);

    expect(bounds.get(seatingKey("17:00"))).toEqual({ min: 1, max: 4 });
  });

  it("leaves a seating out of the map when no party size fits any active table", () => {
    const snapshotFor = () =>
      snapshot({
        tables: [
          {
            id: "t-6",
            name: "6-top",
            capacity: 6,
            minCovers: 1,
            maxCovers: 6,
            isActive: false,
            priority: 1,
          },
        ],
      });

    const bounds = partySizeBoundsBySlot(snapshotFor, DATE, NOW);

    expect(bounds.size).toBe(0);
  });

  it("stretches the bounds across a gap no table covers, per the documented extremes behavior", () => {
    // 2-top seats 1-2, 6-top seats 4-6: party size 3 fits neither, but the
    // bounds still span the full 1..6 range (the caller is told the range can
    // still be refused in the middle; see the slot-party-sizes.ts docstring).
    const snapshotFor = () =>
      snapshot({
        tables: [
          {
            id: "t-2",
            name: "2-top",
            capacity: 2,
            minCovers: 1,
            maxCovers: 2,
            isActive: true,
            priority: 1,
          },
          {
            id: "t-6",
            name: "6-top",
            capacity: 6,
            minCovers: 4,
            maxCovers: 6,
            isActive: true,
            priority: 2,
          },
        ],
      });

    const bounds = partySizeBoundsBySlot(snapshotFor, DATE, NOW);

    expect(bounds.get(seatingKey("17:00"))).toEqual({ min: 1, max: 6 });
  });
});
