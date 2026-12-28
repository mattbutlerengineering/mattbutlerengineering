import { describe, it, expect } from "vitest";
import {
  MAX_ARRIVED_SIGNALS,
  MAX_LATE_SIGNALS,
  guestSignalAvailability,
  type GuestSignalAvailabilityInput,
} from "./guest-signal.js";

// Same boundaries as services/reservations/src/services/can-signal.ts (the server stays authoritative).
const START = "2026-06-15T02:00:00.000Z"; // 19:00 on 2026-06-14 in America/Los_Angeles (PDT)
const MIN = 60_000;
const HOUR = 60 * MIN;

function input(
  overrides: Partial<GuestSignalAvailabilityInput> = {}
): GuestSignalAvailabilityInput {
  return {
    status: "CONFIRMED",
    startTime: START,
    now: new Date(Date.parse(START) - HOUR),
    priorSignals: { late: 0, arrived: 0 },
    ...overrides,
  };
}

const at = (offsetMs: number): Date => new Date(Date.parse(START) + offsetMs);

describe("guestSignalAvailability", () => {
  it("pins the server's caps", () => {
    expect(MAX_LATE_SIGNALS).toBe(3);
    expect(MAX_ARRIVED_SIGNALS).toBe(1);
  });

  it("allows both signals inside the window", () => {
    expect(guestSignalAvailability(input())).toEqual({
      lateAllowed: true,
      arrivedAllowed: true,
      reason: null,
    });
  });

  it("opens inclusively at exactly T-3h and not a millisecond earlier", () => {
    expect(guestSignalAvailability(input({ now: at(-3 * HOUR) })).reason).toBeNull();
    expect(guestSignalAvailability(input({ now: at(-3 * HOUR - 1) })).reason).toBe(
      "outside-window"
    );
  });

  it("closes inclusively at exactly T+45m and not a millisecond later", () => {
    expect(guestSignalAvailability(input({ now: at(45 * MIN) })).reason).toBeNull();
    expect(guestSignalAvailability(input({ now: at(45 * MIN + 1) })).reason).toBe("outside-window");
  });

  it("disables both outside the window", () => {
    expect(guestSignalAvailability(input({ now: at(-4 * HOUR) }))).toEqual({
      lateAllowed: false,
      arrivedAllowed: false,
      reason: "outside-window",
    });
  });

  it("ignores midnight on either side of the start (#14410)", () => {
    // 23:45 PDT on 06-14; 00:05 is the next calendar day but T+20m.
    const late = "2026-06-15T06:45:00.000Z";
    expect(
      guestSignalAvailability(
        input({ startTime: late, now: new Date(Date.parse(late) + 20 * MIN) })
      ).reason
    ).toBeNull();
    // 00:30 PDT on 06-15; T-3h is 21:30 the evening before.
    const early = "2026-06-15T07:30:00.000Z";
    expect(
      guestSignalAvailability(
        input({ startTime: early, now: new Date(Date.parse(early) - 3 * HOUR) })
      ).reason
    ).toBeNull();
  });

  it("refuses anything but a confirmed booking", () => {
    for (const status of ["PENDING", "CANCELLED", "SEATED", "NO_SHOW", "COMPLETED"]) {
      expect(guestSignalAvailability(input({ status }))).toEqual({
        lateAllowed: false,
        arrivedAllowed: false,
        reason: "not-confirmed",
      });
    }
  });

  it("caps late at 3 and arrived at 1 independently, inclusive of the cap", () => {
    expect(
      guestSignalAvailability(input({ priorSignals: { late: 2, arrived: 0 } })).lateAllowed
    ).toBe(true);
    expect(guestSignalAvailability(input({ priorSignals: { late: 3, arrived: 0 } }))).toEqual({
      lateAllowed: false,
      arrivedAllowed: true,
      reason: null,
    });
    expect(guestSignalAvailability(input({ priorSignals: { late: 0, arrived: 1 } }))).toEqual({
      lateAllowed: true,
      arrivedAllowed: false,
      reason: null,
    });
  });

  it("treats an unparseable start time as outside the window", () => {
    expect(guestSignalAvailability(input({ startTime: "not-a-date" })).reason).toBe(
      "outside-window"
    );
  });
});
