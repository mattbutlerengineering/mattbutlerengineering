import { describe, expect, it, vi, beforeEach } from "vitest";

const calls: string[] = [];
const defaultLockedRow = () => [
  { status: "CONFIRMED", start_time: new Date("2026-07-10T22:00:00.000Z") },
];
const tx = {
  $queryRaw: vi.fn(async () => (calls.push("lock"), defaultLockedRow())),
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
    expect(await countGuestSignals("res_1", "2026-07-10T22:00:00.000Z")).toEqual({
      late: 2,
      arrived: 1,
    });
    // Taps sent before a move to this time are about the old one (#14866).
    expect(prisma.reservationEvent.findMany).toHaveBeenCalledWith({
      where: {
        reservationId: "res_1",
        kind: "guest_signal",
        createdAt: { gte: new Date("2026-07-10T19:00:00.000Z") },
      },
      select: { toState: true },
    });
  });
});

describe("recordGuestSignalIfAllowed", () => {
  beforeEach(() => {
    calls.length = 0;
    vi.clearAllMocks();
    tx.$queryRaw.mockImplementation(async () => (calls.push("lock"), defaultLockedRow()));
    tx.reservationEvent.findMany.mockImplementation(async () => (calls.push("findMany"), []));
  });

  it("locks the reservation row, counts signals, and inserts inside one venue transaction when allowed", async () => {
    const verdict = await recordGuestSignalIfAllowed({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: "guest_1",
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "running-late",
      minutes: 15,
    });
    expect(verdict).toEqual({ ok: true, startTime: "2026-07-10T22:00:00.000Z" });
    expect(setVenueContext).toHaveBeenCalledWith(tx, "venue_1");
    expect(calls).toEqual(["setVenueContext", "lock", "findMany", "create"]);
    // Judged on the locked row's start, so taps from before a move are left out (#14866).
    expect(tx.reservationEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: { gte: new Date("2026-07-10T19:00:00.000Z") },
        }),
      })
    );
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
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "arrived",
    });
    expect(arrivedVerdict).toEqual({ ok: false, reason: "cap-reached" });
    expect(tx.reservationEvent.create).not.toHaveBeenCalled();
  });

  it("rejects with not-confirmed when the locked reservation row is no longer CONFIRMED", async () => {
    tx.$queryRaw.mockResolvedValueOnce([
      { status: "CANCELLED", start_time: new Date("2026-07-10T22:00:00.000Z") },
    ] as never);
    const verdict = await recordGuestSignalIfAllowed({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: "guest_1",
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "arrived",
    });
    expect(verdict).toEqual({ ok: false, reason: "not-confirmed" });
    expect(tx.reservationEvent.create).not.toHaveBeenCalled();
  });

  it("rejects with outside-window when the locked reservation start_time moved outside the signal window", async () => {
    tx.$queryRaw.mockResolvedValueOnce([
      { status: "CONFIRMED", start_time: new Date("2026-07-11T22:00:00.000Z") },
    ] as never);
    const verdict = await recordGuestSignalIfAllowed({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: "guest_1",
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "arrived",
    });
    expect(verdict).toEqual({ ok: false, reason: "outside-window" });
    expect(tx.reservationEvent.create).not.toHaveBeenCalled();
  });

  it("rejects with not-confirmed when the locked reservation row no longer exists", async () => {
    tx.$queryRaw.mockResolvedValueOnce([] as never);
    const verdict = await recordGuestSignalIfAllowed({
      reservationId: "res_1",
      venueId: "venue_1",
      guestId: "guest_1",
      now: new Date("2026-07-10T21:00:00.000Z"),
      kind: "arrived",
    });
    expect(verdict).toEqual({ ok: false, reason: "not-confirmed" });
    expect(tx.reservationEvent.create).not.toHaveBeenCalled();
  });
});
