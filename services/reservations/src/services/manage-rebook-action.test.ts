import { describe, expect, it, vi } from "vitest";
import type { AvailabilityConfig, Reservation } from "@mbe/types";
import type { BookingSnapshot } from "@mbe/availability";
import { rebookOfferId } from "@mbe/availability";
import { loadVenueCancellation, rebookVenueCancelled, type RebookDeps } from "./manage-rebook.js";

vi.mock("./database.js", () => ({ prisma: {} }));

const TZ = "America/Los_Angeles";
const NOW = new Date("2026-11-05T12:00:00Z");

const CONFIG: AvailabilityConfig = {
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "regular", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `dinner-${weekday}`,
    weeklyScheduleId: "regular",
    venueServiceId: "vs-dinner",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1080,
    closesAt: 1200,
    seating: { version: 1, interval: 30 },
    bookingTypes: ["online", "phone"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const snapshot: BookingSnapshot = {
  timezone: TZ,
  config: CONFIG,
  tables: [
    {
      id: "t4",
      name: "4-top",
      capacity: 4,
      minCovers: 1,
      maxCovers: 4,
      isActive: true,
      priority: 1,
    },
  ],
  reservations: [],
  holds: [],
  settings: null,
};

const original = {
  id: "res_1",
  date: "2026-11-06",
  startTime: "2026-11-07T01:30:00.000Z",
  partySize: 2,
  status: "CANCELLED",
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: "+15550001111",
  guestId: "guest_1",
} as unknown as Reservation;

const newReservation = { id: "res_2" } as unknown as Reservation;

function makeDeps(overrides: Partial<RebookDeps> = {}): RebookDeps {
  return {
    findCancelOutcome: vi
      .fn()
      .mockResolvedValue({ id: "co_1", refund: "done", rebookedReservationId: null }),
    findRebooked: vi.fn(),
    requiresDeposit: vi.fn().mockResolvedValue(false),
    loadSnapshot: vi.fn().mockResolvedValue({ snapshot }),
    createHold: vi.fn().mockResolvedValue({ success: true, hold: { id: "hold_1" } }),
    confirmHold: vi.fn().mockResolvedValue({ success: true, reservation: newReservation }),
    releaseHold: vi.fn().mockResolvedValue(true),
    linkOutcome: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

/** A currently offered slot, read the way the manage page reads it. */
async function firstOffer(deps: RebookDeps): Promise<{ id: string; date: string }> {
  const result = await loadVenueCancellation(original, "v1", NOW, deps);
  const offer = result?.offers[0];
  if (!offer) throw new Error("expected an offer");
  return offer;
}

describe("rebookVenueCancelled", () => {
  it("carries the guest's notes, occasion and seating preference to the new booking (#14275)", async () => {
    const deps = makeDeps();
    const offer = await firstOffer(deps);
    const asked = { notes: "Nut allergy", occasion: "BIRTHDAY", seatingPreference: "BOOTH" };
    await rebookVenueCancelled({ ...original, ...asked } as Reservation, "v1", offer.id, NOW, deps);
    expect(vi.mocked(deps.confirmHold).mock.calls[0]![0].guestDetails).toMatchObject(asked);
  });

  it("keeps the guest's language and the site they booked on (#14399)", async () => {
    const deps = makeDeps({
      findCancelOutcome: vi.fn().mockResolvedValue({
        id: "co_1",
        refund: "done",
        rebookedReservationId: null,
        locale: "es-MX",
      }),
    });
    const offer = await firstOffer(deps);
    const booked = { ...original, originHost: "eat-sheet.com" } as Reservation;
    await rebookVenueCancelled(booked, "v1", offer.id, NOW, deps);
    expect(vi.mocked(deps.confirmHold).mock.calls[0]![0]).toMatchObject({
      locale: "es-MX",
      originHost: "eat-sheet.com",
    });
  });

  it("asks for the section the guest chose, and takes any table when it is full (#14402)", async () => {
    const patio = { ...original, preferredSectionId: "patio" } as Reservation;
    const deps = makeDeps();
    const offer = await firstOffer(deps);
    await rebookVenueCancelled(patio, "v1", offer.id, NOW, deps);
    expect(vi.mocked(deps.createHold).mock.calls.map(([data]) => data.sectionId)).toEqual([
      "patio",
    ]);

    const full = makeDeps({
      createHold: vi
        .fn()
        .mockResolvedValueOnce({
          success: false,
          refusal: { kind: "unavailable", detail: "Taken" },
        })
        .mockResolvedValueOnce({ success: true, hold: { id: "hold_2" } }),
    });
    const result = await rebookVenueCancelled(patio, "v1", offer.id, NOW, full);
    expect(result.ok).toBe(true);
    expect(vi.mocked(full.createHold).mock.calls.map(([data]) => data.sectionId)).toEqual([
      "patio",
      undefined,
    ]);
    expect(vi.mocked(full.confirmHold).mock.calls[0]![0].holdId).toBe("hold_2");
  });

  it("tries once when the guest chose no section", async () => {
    const deps = makeDeps({
      createHold: vi
        .fn()
        .mockResolvedValue({ success: false, refusal: { kind: "unavailable", detail: "Taken" } }),
    });
    const offer = await firstOffer(deps);
    await rebookVenueCancelled(original, "v1", offer.id, NOW, deps);
    expect(deps.createHold).toHaveBeenCalledTimes(1);
  });

  it("offers no one-tap times for an experience, and books none as a plain table (#14401)", async () => {
    const offer = await firstOffer(makeDeps());
    const deps = makeDeps({
      findCancelOutcome: vi.fn().mockResolvedValue({
        id: "co_1",
        refund: "done",
        rebookedReservationId: null,
        experience: true,
      }),
    });

    expect((await loadVenueCancellation(original, "v1", NOW, deps))?.offers).toEqual([]);
    await expect(rebookVenueCancelled(original, "v1", offer.id, NOW, deps)).resolves.toEqual({
      ok: false,
      reason: "offer-unavailable",
    });
    expect(deps.createHold).not.toHaveBeenCalled();
  });

  it("books the offered slot with the original guest's name, email and phone, and links the outcome", async () => {
    const deps = makeDeps();
    const offer = await firstOffer(deps);

    const result = await rebookVenueCancelled(original, "v1", offer.id, NOW, deps);

    expect(result).toEqual({ ok: true, reservation: newReservation });
    expect(deps.createHold).toHaveBeenCalledWith(
      expect.objectContaining({
        venueId: "v1",
        date: offer.date,
        time: offer.id,
        partySize: 2,
      }),
      expect.any(String)
    );
    const input = vi.mocked(deps.confirmHold).mock.calls[0]![0];
    expect(input.holdId).toBe("hold_1");
    expect(input.venueId).toBe("v1");
    expect(input.guestDetails).toMatchObject({
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      guestPhone: "+15550001111",
      guestId: "guest_1",
    });
    // The link rides the confirm transaction.
    const tx = {} as never;
    await input.inTransaction!(tx, "res_2");
    expect(deps.linkOutcome).toHaveBeenCalledWith(tx, "co_1", "res_2");
  });

  it("refuses with deposit-required where the new booking would need a deposit, booking nothing", async () => {
    const deps = makeDeps({ requiresDeposit: vi.fn().mockResolvedValue(true) });
    const result = await rebookVenueCancelled(
      original,
      "v1",
      rebookOfferId(new Date("2026-11-06T02:00:00Z")),
      NOW,
      deps
    );
    expect(result).toEqual({ ok: false, reason: "deposit-required" });
    expect(deps.createHold).not.toHaveBeenCalled();
  });

  it("refuses with already-rebooked once the outcome is linked", async () => {
    const deps = makeDeps({
      findCancelOutcome: vi
        .fn()
        .mockResolvedValue({ id: "co_1", refund: "done", rebookedReservationId: "res_2" }),
    });
    const result = await rebookVenueCancelled(original, "v1", "x", NOW, deps);
    expect(result).toEqual({ ok: false, reason: "already-rebooked" });
    expect(deps.createHold).not.toHaveBeenCalled();
  });

  it("refuses a booking the venue did not cancel", async () => {
    const deps = makeDeps({ findCancelOutcome: vi.fn().mockResolvedValue(null) });
    const result = await rebookVenueCancelled(original, "v1", "x", NOW, deps);
    expect(result).toEqual({ ok: false, reason: "not-rebookable" });
  });

  it("refuses an offer that is not currently offered", async () => {
    const deps = makeDeps();
    const result = await rebookVenueCancelled(
      original,
      "v1",
      "2026-11-06T00:00:00.000Z",
      NOW,
      deps
    );
    expect(result).toEqual({ ok: false, reason: "offer-unavailable" });
    expect(deps.createHold).not.toHaveBeenCalled();
  });

  it("reports the booking gate's refusal when the hold is refused", async () => {
    const rejection = { code: "closed", message: "closed" };
    const deps = makeDeps({
      createHold: vi
        .fn()
        .mockResolvedValue({ success: false, refusal: { kind: "gate_rejected", rejection } }),
    });
    const offer = await firstOffer(deps);
    const result = await rebookVenueCancelled(original, "v1", offer.id, NOW, deps);
    expect(result).toEqual({ ok: false, reason: "rejected", rejection });
  });

  it("reports a taken slot when no hold can be made", async () => {
    const deps = makeDeps({
      createHold: vi
        .fn()
        .mockResolvedValue({ success: false, refusal: { kind: "unavailable", detail: "taken" } }),
    });
    const offer = await firstOffer(deps);
    const result = await rebookVenueCancelled(original, "v1", offer.id, NOW, deps);
    expect(result).toEqual({ ok: false, reason: "slot-taken" });
  });

  it("answers already-rebooked and releases the hold when a concurrent rebook won the link", async () => {
    const deps = makeDeps({ linkOutcome: vi.fn().mockResolvedValue(false) });
    // The confirm transaction rolls back when the link hook throws.
    vi.mocked(deps.confirmHold).mockImplementation(async (input) => {
      await input.inTransaction!({} as never, "res_2");
      return { success: true, reservation: newReservation };
    });
    const offer = await firstOffer(deps);
    const result = await rebookVenueCancelled(original, "v1", offer.id, NOW, deps);
    expect(result).toEqual({ ok: false, reason: "already-rebooked" });
    expect(deps.releaseHold).toHaveBeenCalledWith("hold_1", expect.any(String));
  });

  it("reports a taken slot and releases the hold when confirming fails on a conflict", async () => {
    const deps = makeDeps({
      confirmHold: vi
        .fn()
        .mockResolvedValue({ success: false, refusal: { kind: "unavailable", detail: "gone" } }),
    });
    const offer = await firstOffer(deps);
    const result = await rebookVenueCancelled(original, "v1", offer.id, NOW, deps);
    expect(result).toEqual({ ok: false, reason: "slot-taken" });
    expect(deps.releaseHold).toHaveBeenCalledWith("hold_1", expect.any(String));
  });

  it("still returns already-rebooked when rollback releaseHold rejects", async () => {
    const deps = makeDeps({
      linkOutcome: vi.fn().mockResolvedValue(false),
      releaseHold: vi.fn().mockRejectedValue(new Error("release failed")),
    });
    vi.mocked(deps.confirmHold).mockImplementation(async (input) => {
      await input.inTransaction!({ id: "tx" } as never, "res_2");
      return { success: true, reservation: newReservation };
    });
    const offer = await firstOffer(deps);
    const result = await rebookVenueCancelled(original, "v1", offer.id, NOW, deps);
    expect(result).toEqual({ ok: false, reason: "already-rebooked" });
    expect(deps.releaseHold).toHaveBeenCalledWith("hold_1", expect.any(String));
  });

  it("rethrows the original confirmHold error when rollback releaseHold also rejects", async () => {
    const deps = makeDeps({
      confirmHold: vi.fn().mockRejectedValue(new Error("db down")),
      releaseHold: vi.fn().mockRejectedValue(new Error("release failed")),
    });
    const offer = await firstOffer(deps);
    await expect(rebookVenueCancelled(original, "v1", offer.id, NOW, deps)).rejects.toThrow(
      "db down"
    );
    expect(deps.releaseHold).toHaveBeenCalledWith("hold_1", expect.any(String));
  });
});
