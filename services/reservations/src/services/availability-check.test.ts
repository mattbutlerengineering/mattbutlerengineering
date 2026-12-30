import { describe, expect, it, vi } from "vitest";
import type * as AssertBookable from "./assert-bookable.js";

vi.mock("./database.js", () => ({ prisma: { venue: { findUnique: vi.fn() } } }));
vi.mock("./availability.js", () => ({ availabilityService: { turnMinutes: vi.fn() } }));
vi.mock("./assert-bookable.js", async (importOriginal) => {
  const actual = await importOriginal<typeof AssertBookable>();
  return { ...actual, judgeBooking: vi.fn() };
});

import { judgeBooking } from "./assert-bookable.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { bookingStay, checkAvailability } from "./availability-check.js";

const NOW = new Date("2026-11-01T12:00:00Z");
const body = { start: "2026-11-06T19:00:00.000Z", partySize: 4, channel: "phone" } as const;

describe("checkAvailability", () => {
  it("judges a phone booking at the start instant, with no override", async () => {
    vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "ok" });

    const result = await checkAvailability("v1", { ...body, tableId: "t1" }, NOW);

    expect(result).toEqual({ kind: "ok" });
    expect(judgeBooking).toHaveBeenCalledWith(
      prisma,
      {
        venueId: "v1",
        tableId: "t1",
        start: new Date(body.start),
        partySize: 4,
        channel: "phone",
      },
      NOW
    );
  });

  it("judges over the booking's real end when given, else leaves the estimate to the engine", async () => {
    vi.mocked(judgeBooking).mockResolvedValue({ kind: "ok" });
    const end = "2026-11-06T20:30:00.000Z";

    await checkAvailability("v1", { ...body, end }, NOW);
    expect(vi.mocked(judgeBooking).mock.calls.at(-1)![1]).toMatchObject({ end: new Date(end) });

    await checkAvailability("v1", body, NOW);
    expect(vi.mocked(judgeBooking).mock.calls.at(-1)![1].end).toBeUndefined();
  });

  it("describes a soft limit with its limits and a human message", async () => {
    vi.mocked(judgeBooking).mockResolvedValueOnce({
      kind: "rejected",
      rejection: { code: "soft-limit", limits: ["pacing"] },
    });
    expect(await checkAvailability("v1", body, NOW)).toEqual({
      kind: "soft",
      limits: ["pacing"],
      message: "This booking is over the pacing limit.",
    });
  });

  it("describes a closure as hard, with the venue's message", async () => {
    vi.mocked(judgeBooking).mockResolvedValueOnce({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "closed", message: "Private event" },
    });
    expect(await checkAvailability("v1", body, NOW)).toEqual({
      kind: "hard",
      reason: "closed",
      message: "Private event",
      // Marked as the venue's own, so the form shows it as written (#15121).
      guestMessage: "Private event",
    });
  });

  it("reports a taken table as a hard conflict", async () => {
    vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "conflict" });
    expect(await checkAvailability("v1", body, NOW)).toEqual({
      kind: "hard",
      reason: "conflict",
      message: "This table is not available at this time.",
    });
  });
});

describe("bookingStay (#14745)", () => {
  it("asks for the turn time at the start, on the venue's clock", async () => {
    const venue = { id: "v1", ianaTimezone: "America/New_York" };
    vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(venue as never);
    vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(150);

    const stay = await bookingStay("v1", { start: body.start, partySize: 4 }, NOW);

    expect(stay).toEqual({ minutes: 150 });
    expect(availabilityService.turnMinutes).toHaveBeenCalledWith(
      venue,
      new Date(body.start),
      4,
      NOW
    );
  });

  it("is null for an unknown venue", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(null);
    expect(await bookingStay("nope", { start: body.start, partySize: 4 }, NOW)).toBeNull();
  });
});
