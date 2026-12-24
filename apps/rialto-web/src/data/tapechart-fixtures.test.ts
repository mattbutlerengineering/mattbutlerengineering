import { describe, it, expect, vi, afterEach } from "vitest";
import {
  makeRooms,
  makeReservations,
  defaultDateRange,
  makeOverlapScenario,
  classifyDormAsShared,
} from "./tapechart-fixtures.js";

describe("makeRooms", () => {
  it("returns 30 rooms by default", () => {
    const rooms = makeRooms();
    expect(rooms).toHaveLength(30);
  });

  it("returns the requested count", () => {
    expect(makeRooms(5)).toHaveLength(5);
    expect(makeRooms(10)).toHaveLength(10);
  });

  it("each room has required fields", () => {
    const rooms = makeRooms(5);
    for (const room of rooms) {
      expect(room.id).toBeTruthy();
      expect(room.name).toBeTruthy();
      expect(room.category).toMatch(/^(Standard|Deluxe|Suite)$/);
      expect(typeof room.capacity).toBe("number");
      expect(room.capacity).toBeGreaterThan(0);
      expect(room.status).toBeTruthy();
    }
  });

  it("room IDs are unique", () => {
    const rooms = makeRooms(30);
    const ids = rooms.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("room IDs follow room-{number} pattern", () => {
    const rooms = makeRooms(5);
    for (const room of rooms) {
      expect(room.id).toMatch(/^room-\d+$/);
    }
  });

  it("categories are distributed correctly", () => {
    const rooms = makeRooms(20);
    const standard = rooms.filter((r) => r.category === "Standard");
    const deluxe = rooms.filter((r) => r.category === "Deluxe");
    const suite = rooms.filter((r) => r.category === "Suite");
    // Standard: first 50%, Deluxe: 50-85%, Suite: 85-100%
    expect(standard.length).toBe(10); // 50% of 20
    expect(deluxe.length).toBeGreaterThan(0);
    expect(suite.length).toBeGreaterThan(0);
  });

  it("Standard rooms have capacity 2", () => {
    const rooms = makeRooms(10);
    for (const room of rooms.filter((r) => r.category === "Standard")) {
      expect(room.capacity).toBe(2);
    }
  });

  it("Deluxe rooms have capacity 3", () => {
    const rooms = makeRooms(10);
    for (const room of rooms.filter((r) => r.category === "Deluxe")) {
      expect(room.capacity).toBe(3);
    }
  });

  it("Suite rooms have capacity 4", () => {
    const rooms = makeRooms(100);
    for (const room of rooms.filter((r) => r.category === "Suite")) {
      expect(room.capacity).toBe(4);
    }
  });

  it("is deterministic — same output on repeat calls", () => {
    const a = makeRooms(10);
    const b = makeRooms(10);
    expect(a).toEqual(b);
  });
});

describe("makeReservations", () => {
  it("returns an empty array when rangeDays <= 0", () => {
    const rooms = makeRooms(5);
    // Same start and end date
    expect(makeReservations(rooms, "2026-01-10", "2026-01-10")).toHaveLength(0);
    // End before start
    expect(makeReservations(rooms, "2026-01-15", "2026-01-10")).toHaveLength(0);
  });

  it("returns reservations for a valid date range", () => {
    const rooms = makeRooms(5);
    const reservations = makeReservations(rooms, "2026-01-01", "2026-01-15");
    expect(reservations.length).toBeGreaterThan(0);
  });

  it("each reservation references a valid room ID", () => {
    const rooms = makeRooms(10);
    const roomIds = new Set(rooms.map((r) => r.id));
    const reservations = makeReservations(rooms, "2026-01-01", "2026-01-15");
    for (const res of reservations) {
      expect(roomIds.has(res.roomId)).toBe(true);
    }
  });

  it("each reservation has required fields", () => {
    const rooms = makeRooms(5);
    const reservations = makeReservations(rooms, "2026-01-01", "2026-01-14");
    for (const res of reservations) {
      expect(res.id).toBeTruthy();
      expect(res.roomId).toBeTruthy();
      expect(res.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.status).toMatch(/^(confirmed|checkedIn|tentative)$/);
      expect(res.guestName).toBeTruthy();
      expect(res.partySize).toBeGreaterThan(0);
      expect(res.ratePerNight).toBeGreaterThan(0);
      expect(res.currency).toBe("USD");
      expect(res.source).toBeTruthy();
    }
  });

  it("uses canonical channel names without inserted spaces", () => {
    const rooms = makeRooms(30);
    const reservations = makeReservations(rooms, "2026-01-01", "2026-04-01", 1);
    const sources = new Set(reservations.map((r) => r.source));
    expect(sources.has("Goibibo")).toBe(true);
    expect(sources.has("MakeMyTrip")).toBe(true);
    expect(sources.has("Go ibibo")).toBe(false);
    expect(sources.has("Make my Trip")).toBe(false);
  });

  it("reservation start is before end", () => {
    const rooms = makeRooms(10);
    const reservations = makeReservations(rooms, "2026-01-01", "2026-01-14");
    for (const res of reservations) {
      expect(res.start < res.end).toBe(true);
    }
  });

  it("reservation IDs are unique", () => {
    const rooms = makeRooms(10);
    const reservations = makeReservations(rooms, "2026-01-01", "2026-01-14");
    const ids = reservations.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("is deterministic — same output on repeat calls", () => {
    const rooms = makeRooms(5);
    const a = makeReservations(rooms, "2026-01-01", "2026-01-14");
    const b = makeReservations(rooms, "2026-01-01", "2026-01-14");
    expect(a).toEqual(b);
  });

  it("returns no reservations when rooms is empty", () => {
    expect(makeReservations([], "2026-01-01", "2026-01-14")).toHaveLength(0);
  });

  it("density 0 produces no reservations", () => {
    const rooms = makeRooms(10);
    const reservations = makeReservations(rooms, "2026-01-01", "2026-01-30", 0);
    expect(reservations).toHaveLength(0);
  });
});

describe("makeOverlapScenario", () => {
  const addDays = (iso: string, n: number) =>
    new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  it("is deterministic and returns fresh objects", () => {
    const a = makeOverlapScenario();
    const b = makeOverlapScenario();
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a.rooms).not.toBe(b.rooms);
    expect(a.reservations).not.toBe(b.reservations);
    expect(a.rooms[0]).not.toBe(b.rooms[0]);
    expect(a.reservations[0]).not.toBe(b.reservations[0]);
  });

  it("is well-formed", () => {
    const { rooms, reservations, startDate, endDate } = makeOverlapScenario();
    expect(rooms).toHaveLength(4);
    expect(reservations).toHaveLength(9);
    const roomIds = new Set(rooms.map((r) => r.id));
    expect(new Set(reservations.map((r) => r.id)).size).toBe(reservations.length);
    expect(new Set(reservations.map((r) => r.guestName)).size).toBe(reservations.length);
    for (const res of reservations) {
      expect(roomIds.has(res.roomId)).toBe(true);
      expect(res.start < res.end).toBe(true);
      expect(res.start >= startDate).toBe(true);
      expect(res.end <= endDate).toBe(true);
    }
  });

  it("contains a 3-deep stack", () => {
    const { rooms, reservations, startDate, endDate } = makeOverlapScenario();
    let deepest = 0;
    for (const room of rooms) {
      for (let day: string = startDate; day < endDate; day = addDays(day, 1)) {
        const active = reservations.filter(
          (r) => r.roomId === room.id && r.start <= day && day < r.end
        ).length;
        deepest = Math.max(deepest, active);
      }
    }
    expect(deepest).toBeGreaterThanOrEqual(3);
  });

  it("has both conflict and shared pairs under the dorm rule", () => {
    const { rooms, reservations } = makeOverlapScenario();
    const classify = classifyDormAsShared(rooms);
    const kinds = new Set<string>();
    for (let i = 0; i < reservations.length; i++) {
      for (let j = i + 1; j < reservations.length; j++) {
        const a = reservations[i]!;
        const b = reservations[j]!;
        if (a.roomId !== b.roomId) continue;
        if (a.start < b.end && b.start < a.end) kinds.add(classify(a, b));
      }
    }
    expect(kinds.has("conflict")).toBe(true);
    expect(kinds.has("shared")).toBe(true);
  });

  it("guest names cannot collide with the playground name pools", () => {
    const pool = new Set<string>();
    for (const r of makeReservations(makeRooms(30), "2026-01-01", "2026-04-01", 1)) {
      for (const token of (r.guestName ?? "").split(" ")) pool.add(token);
    }
    expect(pool.size).toBeGreaterThan(20);
    for (const r of makeOverlapScenario().reservations) {
      for (const token of (r.guestName ?? "").split(" ")) {
        expect(pool.has(token)).toBe(false);
      }
    }
  });
});

describe("defaultDateRange", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns an object with startDate and endDate strings", () => {
    const { startDate, endDate } = defaultDateRange();
    expect(startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("endDate is 14 days after startDate", () => {
    const { startDate, endDate } = defaultDateRange();
    const start = new Date(startDate + "T00:00:00Z");
    const end = new Date(endDate + "T00:00:00Z");
    const diffDays = (end.getTime() - start.getTime()) / 86400000;
    expect(diffDays).toBe(14);
  });

  it("startDate is always a Thursday (UTC)", () => {
    const { startDate } = defaultDateRange();
    const d = new Date(startDate + "T00:00:00Z");
    // Thursday is day 4 in UTC (0=Sun)
    expect(d.getUTCDay()).toBe(4);
  });

  it("is stable when called from a known Thursday", () => {
    // 2026-01-01 is a Thursday
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const { startDate, endDate } = defaultDateRange();
    expect(startDate).toBe("2026-01-01");
    expect(endDate).toBe("2026-01-15");
    vi.useRealTimers();
  });

  it("rolls back to prior Thursday when called from a non-Thursday", () => {
    // 2026-01-05 is a Monday (day 1) — should roll back to 2025-12-25 (Thursday)
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-05T12:00:00Z"));
    const { startDate } = defaultDateRange();
    const d = new Date(startDate + "T00:00:00Z");
    expect(d.getUTCDay()).toBe(4); // Must be a Thursday
    vi.useRealTimers();
  });
});
