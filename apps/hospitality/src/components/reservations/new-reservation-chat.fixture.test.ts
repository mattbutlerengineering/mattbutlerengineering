import { describe, it, expect, vi } from "vitest";
import type { Guest, Table } from "@mbe/types";
import { defaultT } from "../../i18n/default-t.js";
import {
  createNewReservationChatAdapter,
  type NewReservationBindings,
} from "./new-reservation-chat-adapter.js";
import {
  FIXTURE_PASS_THRESHOLD,
  FIXTURE_TODAY,
  GARCIA_GUESTS,
  NEW_RESERVATION_FIXTURES,
  scoreFixtureRun,
} from "./new-reservation-chat.fixture.js";

const TABLES = [
  { id: "t2", name: "Two top", capacity: 2, minCovers: 1, maxCovers: null, isActive: true },
  { id: "t8", name: "Long table", capacity: 8, minCovers: 1, maxCovers: null, isActive: true },
] as Table[];

// Every quarter hour from 11:00 to 22:45 UTC, on whatever date is asked for.
function openSlots(date: string) {
  return Array.from({ length: 48 }, (_, i) => {
    const hh = String(11 + Math.floor(i / 4)).padStart(2, "0");
    const mm = String((i % 4) * 15).padStart(2, "0");
    return { time: `${date}T${hh}:${mm}:00.000Z`, available: true };
  });
}

const DRAFT = {
  guestId: "",
  guestName: "",
  guestEmail: "",
  guestPhone: "",
  partySize: "2",
  date: FIXTURE_TODAY,
  startTime: "",
  tableId: "t2",
  occasion: "none",
  seatingPreference: "no_preference",
};

function adapter() {
  const bindings: NewReservationBindings = {
    venueId: "venue-1",
    timeZone: "UTC",
    tables: TABLES,
    draft: DRAFT,
    api: {
      availability: {
        getTimeSlots: vi.fn(async ({ date }: { date: string }) => openSlots(date)),
      },
      guests: {
        get: vi.fn(async (id: string) => ({ id, name: id }) as Guest),
      },
    } as unknown as NewReservationBindings["api"],
    guestCache: new Map(),
    t: defaultT,
    formatCalendarDate: (day) => day,
    formatLocalTime: (hhmm) => hhmm,
    setFormValue: vi.fn(),
    handlePartySizeChange: vi.fn(),
    setTableId: vi.fn(),
    setOccasion: vi.fn(),
    setSeatingPreference: vi.fn(),
    handlePick: vi.fn(),
  };
  return createNewReservationChatAdapter(bindings);
}

describe("new-reservation fixtures", () => {
  it("has ten phrasings, each stating at least one field", () => {
    expect(NEW_RESERVATION_FIXTURES).toHaveLength(10);
    for (const { phrasing, expected } of NEW_RESERVATION_FIXTURES) {
      expect(phrasing.length).toBeGreaterThan(3);
      expect(Object.keys(expected).length).toBeGreaterThan(0);
    }
  });

  it.each(NEW_RESERVATION_FIXTURES.map((f) => [f.phrasing, f.expected] as const))(
    "the expected patch for %s passes the adapter",
    async (_phrasing, expected) => {
      const out = await adapter().validate(
        { form: "newReservation", data: { ...expected } },
        { draft: DRAFT }
      );
      expect(out).toEqual({ kind: "applied", data: expected });
    }
  );

  it("marks the one phrasing that names two guests as asking which one", () => {
    const asking = NEW_RESERVATION_FIXTURES.filter((f) => f.asksWhichGuest);
    expect(asking.map((f) => f.phrasing)).toEqual(["6 for the Garcias Friday at 7, window"]);
    expect(asking[0]!.expected).not.toHaveProperty("guestId");
    expect(GARCIA_GUESTS.map((g) => g.name)).toEqual(["Ana Garcia", "Luis Garcia"]);
  });
});

describe("scoreFixtureRun", () => {
  const exact = NEW_RESERVATION_FIXTURES.map((f) => ({ ...f.expected }));

  it("passes at 10 of 10 and at the 8 of 10 line", () => {
    expect(scoreFixtureRun(exact)).toEqual({ matched: 10, total: 10, pass: true });
    const eight = [...exact.slice(0, FIXTURE_PASS_THRESHOLD), null, null];
    expect(scoreFixtureRun(eight)).toEqual({ matched: 8, total: 10, pass: true });
  });

  it("fails at 7 of 10, and when a field is wrong or extra", () => {
    const seven = [...exact.slice(0, 7), null, null, null];
    expect(scoreFixtureRun(seven).pass).toBe(false);
    const wrong = exact.map((p, i) => (i === 0 ? { ...p, startTime: "20:00" } : p));
    expect(scoreFixtureRun(wrong).matched).toBe(9);
    const extra = exact.map((p, i) => (i === 1 ? { ...p, occasion: "birthday" } : p));
    expect(scoreFixtureRun(extra).matched).toBe(9);
  });
});
