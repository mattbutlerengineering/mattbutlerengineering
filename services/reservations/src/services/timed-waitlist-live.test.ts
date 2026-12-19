import { describe, it, expect, vi, beforeEach } from "vitest";

const { runPipeline, resolveDay, tableFindMany } = vi.hoisted(() => ({
  runPipeline: vi.fn(),
  resolveDay: vi.fn(),
  tableFindMany: vi.fn(),
}));
vi.mock("@mbe/availability", () => ({
  addDays: (d: string) => d,
  localDateTimeOf: () => ({ date: "2027-03-14" }),
  serviceDayInstant: vi.fn(() => new Date("2027-03-20T19:00:00.000Z")),
  runPipeline: (...args: unknown[]) => runPipeline(...args),
  resolveDay: (...args: unknown[]) => resolveDay(...args),
}));
vi.mock("./availability-snapshot.js", () => ({
  loadAvailabilitySnapshot: vi.fn(async () => ({
    snapshot: { timezone: "America/Los_Angeles" },
    venueSettings: {},
  })),
}));
vi.mock("./slot-rules.js", () => ({
  bookingWindow: () => ({ earliest: new Date(0), latestLocalDate: "2027-12-31" }),
}));
vi.mock("./database.js", () => ({
  prisma: { table: { findMany: (...a: unknown[]) => tableFindMany(...a) } },
}));

import { liveCanEverSeat, liveWalk } from "./timed-waitlist-live.js";

const NOW = new Date("2027-03-14T18:00:00.000Z");
const query = { serviceDate: "2027-03-20", time: "19:00", partySize: 4 };

describe("liveWalk", () => {
  beforeEach(() => vi.clearAllMocks());

  it("answers from the pipeline on the online channel and reads the day's waitlist switch", async () => {
    runPipeline.mockReturnValue({ outcome: "unavailable", code: "pacing" });
    resolveDay.mockReturnValue({ bookingOpen: { online: true, phone: true, waitlist: false } });
    const verdict = await liveWalk("venue-1", query, NOW);
    expect(verdict).toEqual({ outcome: "unavailable", code: "pacing", waitlistOpen: false });
    expect(runPipeline).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ partySize: 4, channel: "online" }),
      NOW,
      expect.anything()
    );
  });
});

describe("liveCanEverSeat", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is true when some bookable table can take the party", async () => {
    tableFindMany.mockResolvedValue([
      { capacity: 2, maxCovers: null },
      { capacity: 6, maxCovers: 8 },
    ]);
    expect(await liveCanEverSeat("venue-1", 7)).toBe(true);
  });

  it("is false when the party is larger than every table", async () => {
    tableFindMany.mockResolvedValue([
      { capacity: 2, maxCovers: null },
      { capacity: 6, maxCovers: null },
    ]);
    expect(await liveCanEverSeat("venue-1", 7)).toBe(false);
  });
});
