import { describe, expect, it, vi, beforeEach } from "vitest";

const calls: string[] = [];
const tx = {
  $queryRaw: vi.fn(async () => (calls.push("lock"), [])),
  reservationEvent: {
    findMany: vi.fn(async () => (calls.push("findMany"), [])),
    create: vi.fn(async () => (calls.push("create"), {})),
  },
};

vi.mock("./database.js", () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    reservationEvent: { findMany: vi.fn() },
  },
}));
vi.mock("../middleware/venue-context.js", () => ({
  setVenueContext: vi.fn(async () => {
    calls.push("setVenueContext");
  }),
}));

import { prisma } from "./database.js";
import { setVenueContext } from "../middleware/venue-context.js";
import {
  countGuestSignals,
  recordGuestSignal,
  recordGuestSignalIfAllowed,
} from "./guest-signal.js";

describe("recordGuestSignal", () => {
  beforeEach(() => {
    calls.length = 0;
    vi.clearAllMocks();
  });

  it("sets the venue context before inserting the event (explicit $transaction is unscoped)", async () => {
    await recordGuestSignal({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: "guest_1",
      kind: "running-late",
      minutes: 15,
    });
    expect(setVenueContext).toHaveBeenCalledWith(tx, "venue_1");
    expect(calls).toEqual(["setVenueContext", "create"]);
    expect(tx.reservationEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reservationId: "res_1",
        venueId: "venue_1",
        kind: "guest_signal",
        actorType: "guest",
        toState: { signal: "running-late", minutes: 15 },
      }),
    });
  });
});

describe("countGuestSignals", () => {
  it("counts late and arrived signals separately", async () => {
    vi.mocked(prisma.reservationEvent.findMany).mockResolvedValueOnce([
      { toState: { signal: "running-late", minutes: 5 } },
      { toState: { signal: "running-late", minutes: 15 } },
      { toState: { signal: "arrived" } },
      { toState: null },
    ] as never);
    expect(await countGuestSignals("res_1")).toEqual({ late: 2, arrived: 1 });
  });
});

describe("recordGuestSignalIfAllowed", () => {
  beforeEach(() => {
    calls.length = 0;
    vi.clearAllMocks();
    tx.reservationEvent.findMany.mockImplementation(async () => (calls.push("findMany"), []));
  });

  it("locks the reservation row, counts signals, and inserts inside one venue transaction when allowed", async () => {
    const verdict = await recordGuestSignalIfAllowed({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: "guest_1",
      status: "CONFIRMED",
      startTime: "2026-07-10T22:00:00.000Z",
      timezone: "America/New_York",
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "running-late",
      minutes: 15,
    });
    expect(verdict).toEqual({ ok: true });
    expect(setVenueContext).toHaveBeenCalledWith(tx, "venue_1");
    expect(calls).toEqual(["setVenueContext", "lock", "findMany", "create"]);
    expect(tx.reservationEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reservationId: "res_1",
        venueId: "venue_1",
        kind: "guest_signal",
        toState: { signal: "running-late", minutes: 15 },
      }),
    });
  });

  it("returns cap-reached without inserting when late or arrived cap is already met", async () => {
    tx.reservationEvent.findMany.mockResolvedValueOnce([
      { toState: { signal: "running-late", minutes: 5 } },
      { toState: { signal: "running-late", minutes: 5 } },
      { toState: { signal: "running-late", minutes: 15 } },
    ] as never);
    const lateVerdict = await recordGuestSignalIfAllowed({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: null,
      status: "CONFIRMED",
      startTime: "2026-07-10T22:00:00.000Z",
      timezone: "America/New_York",
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "running-late",
      minutes: 5,
    });
    expect(lateVerdict).toEqual({ ok: false, reason: "cap-reached" });
    expect(tx.reservationEvent.create).not.toHaveBeenCalled();

    tx.reservationEvent.findMany.mockResolvedValueOnce([
      { toState: { signal: "arrived" } },
    ] as never);
    const arrivedVerdict = await recordGuestSignalIfAllowed({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: null,
      status: "CONFIRMED",
      startTime: "2026-07-10T22:00:00.000Z",
      timezone: "America/New_York",
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "arrived",
    });
    expect(arrivedVerdict).toEqual({ ok: false, reason: "cap-reached" });
    expect(tx.reservationEvent.create).not.toHaveBeenCalled();
  });
});
