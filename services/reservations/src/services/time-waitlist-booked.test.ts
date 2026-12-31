import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  timeWaitlistEntry: { findMany: vi.fn(), update: vi.fn() },
  reservation: { findMany: vi.fn() },
  venue: { findUnique: vi.fn() },
}));
vi.mock("./database.js", () => ({ prisma: db }));

const { createPrismaTimeWaitlistStore } = await import("./time-waitlist.js");

const store = createPrismaTimeWaitlistStore();
const CLAIMED_AT = new Date("2026-07-10T12:00:00.000Z");
const AFTER_CLAIM = new Date("2026-07-10T12:05:00.000Z");
const JOINED_FIRST = new Date("2026-07-09T12:00:00.000Z");
const waiting = [
  { id: "same-guest", guestPhone: "4155550123", createdAt: JOINED_FIRST },
  { id: "someone-else", guestPhone: "+14155559999", createdAt: JOINED_FIRST },
];
const alreadyBooked = async () => [...(await store.findAlreadyBooked("v1", "2026-07-18", waiting))];

/** A guest who booked the table they were offered from the time waitlist (#14922). */
describe("findAlreadyBooked", () => {
  beforeEach(() => {
    db.venue.findUnique.mockResolvedValue({
      settings: {
        profile: {
          address: {
            line1: "1 Main St",
            city: "Austin",
            region: "TX",
            postalCode: "78701",
            country: "US",
          },
        },
      },
    });
    db.timeWaitlistEntry.findMany.mockResolvedValue([
      { guestPhone: "+14155550123", claimSessionId: "session-1", updatedAt: CLAIMED_AT },
    ]);
    db.reservation.findMany.mockResolvedValue([
      { createdAt: AFTER_CLAIM, guestPhone: "(415) 555-0123", guest: null },
    ]);
  });

  it("finds the guest's other entries, however the phone was typed", async () => {
    expect(await alreadyBooked()).toEqual(["same-guest"]);
    expect(db.timeWaitlistEntry.findMany).toHaveBeenCalledWith({
      where: { venueId: "v1", serviceDate: "2026-07-18", status: "CLAIMED" },
      select: { guestPhone: true, claimSessionId: true, updatedAt: true },
    });
    // A booking that was cancelled puts the guest back in line for offers.
    expect(db.reservation.findMany).toHaveBeenCalledWith({
      where: {
        venueId: "v1",
        date: new Date("2026-07-18T00:00:00.000Z"),
        status: { notIn: ["CANCELLED", "NO_SHOW"] },
      },
      select: {
        createdAt: true,
        originSessionId: true,
        guestPhone: true,
        guest: { select: { phone: true } },
      },
    });
  });

  it("reads the phone on the guest's profile when the booking has none", async () => {
    db.reservation.findMany.mockResolvedValue([
      { createdAt: AFTER_CLAIM, guestPhone: null, guest: { phone: "+14155550123" } },
    ]);
    expect(await alreadyBooked()).toEqual(["same-guest"]);
  });

  it("knows a booking with no phone by the session that claimed the offer", async () => {
    db.reservation.findMany.mockResolvedValue([
      { createdAt: AFTER_CLAIM, originSessionId: "session-1", guestPhone: null, guest: null },
    ]);
    expect(await alreadyBooked()).toEqual(["same-guest"]);
  });

  it("does not take two missing sessions for the same one", async () => {
    db.timeWaitlistEntry.findMany.mockResolvedValue([
      { guestPhone: "+14155550123", claimSessionId: null, updatedAt: CLAIMED_AT },
    ]);
    db.reservation.findMany.mockResolvedValue([
      { createdAt: AFTER_CLAIM, originSessionId: null, guestPhone: null, guest: null },
    ]);
    expect(await alreadyBooked()).toEqual([]);
  });

  it("keeps the session on the claim", async () => {
    db.timeWaitlistEntry.update.mockResolvedValue({ id: "tw-1", status: "CLAIMED" });
    await store.markClaimed("tw-1", "token", "session-1");
    expect(db.timeWaitlistEntry.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "CLAIMED", claimSessionId: "session-1" } })
    );
  });

  it("keeps offering a guest who claimed a table and never booked it", async () => {
    db.reservation.findMany.mockResolvedValue([
      { createdAt: AFTER_CLAIM, guestPhone: null, guest: null },
    ]);
    expect(await alreadyBooked()).toEqual([]);
  });

  it("does not take a booking from before the claim for the claimed table (#15187)", async () => {
    db.reservation.findMany.mockResolvedValue([
      {
        createdAt: new Date("2026-07-01T12:00:00.000Z"),
        originSessionId: "another-visit",
        guestPhone: "+14155550123",
        guest: null,
      },
    ]);
    expect(await alreadyBooked()).toEqual([]);
  });

  it("offers a guest who joins another list after booking the table they claimed (#15188)", async () => {
    const joinedLater = {
      id: "wants-this-too",
      guestPhone: "4155550123",
      createdAt: new Date("2026-07-10T18:00:00.000Z"),
    };
    const find = () => store.findAlreadyBooked("v1", "2026-07-18", [...waiting, joinedLater]);
    expect([...(await find())]).toEqual(["same-guest"]);

    // Booking a second offer settles the lists joined before it, as the first booking did.
    db.reservation.findMany.mockResolvedValue([
      { createdAt: AFTER_CLAIM, guestPhone: "+14155550123", guest: null },
      { createdAt: new Date("2026-07-11T12:00:00.000Z"), guestPhone: "+14155550123", guest: null },
    ]);
    expect([...(await find())]).toEqual(["same-guest", "wants-this-too"]);
  });

  it("passes nobody over for a booking alone: anyone can type someone else's phone", async () => {
    db.timeWaitlistEntry.findMany.mockResolvedValue([]);
    expect(await alreadyBooked()).toEqual([]);
    expect(db.reservation.findMany).not.toHaveBeenCalled();
  });
});
