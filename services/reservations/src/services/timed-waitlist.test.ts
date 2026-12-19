import { describe, it, expect, vi, beforeEach } from "vitest";

const tx = {
  timedWaitlistEntry: {
    create: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  },
};

vi.mock("./database.js", () => ({
  prisma: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) },
}));
vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

import {
  TIMED_CLAIM_WINDOW_MS,
  endPastDates,
  expireOffers,
  joinTimedWaitlist,
  offerFreedTime,
  type TimedWaitlistDeps,
} from "./timed-waitlist.js";

const NOW = new Date("2027-03-14T18:00:00.000Z");
const slot = { serviceDate: "2027-03-20", time: "19:00" };

function makeDeps(overrides: Partial<TimedWaitlistDeps> = {}): TimedWaitlistDeps {
  return {
    walk: vi.fn(async () => ({
      outcome: "unavailable" as const,
      code: "no_table",
      waitlistOpen: true,
    })),
    canEverSeat: vi.fn(async () => true),
    notify: vi.fn(async () => undefined),
    ...overrides,
  };
}

const joinInput = {
  venueId: "venue-1",
  ...slot,
  partySize: 4,
  guestName: "Ada",
  guestPhone: "+15555550100",
};

describe("joinTimedWaitlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.timedWaitlistEntry.create.mockImplementation(async ({ data }: { data: object }) => ({
      id: "tw-1",
      status: "waiting",
      ...data,
    }));
  });

  it.each(["no_table", "pacing"] as const)(
    "joins when the pipeline refuses with %s",
    async (code) => {
      const deps = makeDeps({
        walk: vi.fn(async () => ({ outcome: "unavailable" as const, code, waitlistOpen: true })),
      });
      const result = await joinTimedWaitlist(joinInput, deps, NOW);
      expect(result.kind).toBe("joined");
      expect(tx.timedWaitlistEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          venueId: "venue-1",
          serviceDate: new Date("2027-03-20T00:00:00.000Z"),
          requestedTime: "19:00",
          partySize: 4,
        }),
      });
    }
  );

  it.each([
    "booking_off",
    "not_released",
    "too_soon",
    "too_far",
    "closed",
    "channel_not_offered",
    "party_size",
    "outside_service",
    "after_last_seating",
    "blocked",
    "members_only",
    "guest_cap",
  ] as const)("refuses %s", async (code) => {
    const deps = makeDeps({
      walk: vi.fn(async () => ({ outcome: "unavailable" as const, code, waitlistOpen: true })),
    });
    const result = await joinTimedWaitlist(joinInput, deps, NOW);
    expect(result).toEqual({ kind: "refused", reason: "not_waitlistable", code });
    expect(tx.timedWaitlistEntry.create).not.toHaveBeenCalled();
  });

  it("refuses when the waitlist channel is closed", async () => {
    const deps = makeDeps({
      walk: vi.fn(async () => ({
        outcome: "unavailable" as const,
        code: "no_table",
        waitlistOpen: false,
      })),
    });
    const result = await joinTimedWaitlist(joinInput, deps, NOW);
    expect(result).toEqual({ kind: "refused", reason: "channel_closed" });
    expect(tx.timedWaitlistEntry.create).not.toHaveBeenCalled();
  });

  it("refuses an available time", async () => {
    const deps = makeDeps({
      walk: vi.fn(async () => ({ outcome: "available" as const, waitlistOpen: true })),
    });
    const result = await joinTimedWaitlist(joinInput, deps, NOW);
    expect(result).toEqual({ kind: "refused", reason: "time_available" });
  });

  it("refuses a party no table could ever seat", async () => {
    const deps = makeDeps({ canEverSeat: vi.fn(async () => false) });
    const result = await joinTimedWaitlist(joinInput, deps, NOW);
    expect(result).toEqual({ kind: "refused", reason: "never_fits" });
    expect(tx.timedWaitlistEntry.create).not.toHaveBeenCalled();
  });
});

const entry = (id: string, createdAt: string, partySize = 2) => ({
  id,
  venueId: "venue-1",
  serviceDate: new Date("2027-03-20T00:00:00.000Z"),
  requestedTime: "19:00",
  partySize,
  guestName: id,
  guestPhone: "+15555550100",
  status: "waiting",
  createdAt: new Date(createdAt),
});

describe("offerFreedTime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.timedWaitlistEntry.findFirst.mockResolvedValue(null);
    tx.timedWaitlistEntry.updateMany.mockResolvedValue({ count: 1 });
  });

  it("runs the pipeline before any claim or message", async () => {
    tx.timedWaitlistEntry.findMany.mockResolvedValue([entry("a", "2027-03-10T10:00:00Z")]);
    const order: string[] = [];
    const deps = makeDeps({
      walk: vi.fn(async () => {
        order.push("walk");
        return { outcome: "available" as const, waitlistOpen: true };
      }),
      notify: vi.fn(async () => {
        order.push("notify");
      }),
    });
    tx.timedWaitlistEntry.updateMany.mockImplementation(async () => {
      order.push("claim");
      return { count: 1 };
    });
    await offerFreedTime("venue-1", slot, deps, NOW);
    expect(order).toEqual(["walk", "claim", "notify"]);
  });

  it("makes no offer when a new block means the time is no longer available", async () => {
    tx.timedWaitlistEntry.findMany.mockResolvedValue([entry("a", "2027-03-10T10:00:00Z")]);
    const deps = makeDeps({
      walk: vi.fn(async () => ({
        outcome: "unavailable" as const,
        code: "blocked",
        waitlistOpen: true,
      })),
    });
    const result = await offerFreedTime("venue-1", slot, deps, NOW);
    expect(result).toEqual({ kind: "none" });
    expect(tx.timedWaitlistEntry.updateMany).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it("offers only the first eligible party by join time", async () => {
    tx.timedWaitlistEntry.findMany.mockResolvedValue([
      entry("big", "2027-03-10T09:00:00Z", 8),
      entry("second", "2027-03-10T10:00:00Z"),
      entry("third", "2027-03-10T11:00:00Z"),
    ]);
    const deps = makeDeps({
      walk: vi.fn(async (_v, q) =>
        q.partySize > 4
          ? { outcome: "unavailable" as const, code: "no_table", waitlistOpen: true }
          : { outcome: "available" as const, waitlistOpen: true }
      ),
    });
    const result = await offerFreedTime("venue-1", slot, deps, NOW);
    expect(result).toEqual({ kind: "offered", entryId: "second" });
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(tx.timedWaitlistEntry.updateMany).toHaveBeenCalledWith({
      where: { id: "second", venueId: "venue-1", status: "waiting" },
      data: {
        status: "notified",
        notifiedAt: NOW,
        expiresAt: new Date(NOW.getTime() + TIMED_CLAIM_WINDOW_MS),
      },
    });
  });

  it("waits while an earlier offer for the same time is still open", async () => {
    tx.timedWaitlistEntry.findFirst.mockResolvedValue({ id: "open" });
    const deps = makeDeps();
    const result = await offerFreedTime("venue-1", slot, deps, NOW);
    expect(result).toEqual({ kind: "none" });
    expect(deps.walk).not.toHaveBeenCalled();
  });

  it("skips an entry another worker already claimed", async () => {
    tx.timedWaitlistEntry.findMany.mockResolvedValue([
      entry("a", "2027-03-10T10:00:00Z"),
      entry("b", "2027-03-10T11:00:00Z"),
    ]);
    tx.timedWaitlistEntry.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    const deps = makeDeps({
      walk: vi.fn(async () => ({ outcome: "available" as const, waitlistOpen: true })),
    });
    const result = await offerFreedTime("venue-1", slot, deps, NOW);
    expect(result).toEqual({ kind: "offered", entryId: "b" });
  });
});

describe("expireOffers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.timedWaitlistEntry.findFirst.mockResolvedValue(null);
    tx.timedWaitlistEntry.updateMany.mockResolvedValue({ count: 1 });
  });

  it("expires a lapsed offer and passes the time to the next entry", async () => {
    tx.timedWaitlistEntry.findMany
      .mockResolvedValueOnce([{ ...entry("a", "2027-03-10T10:00:00Z"), status: "notified" }])
      .mockResolvedValueOnce([entry("b", "2027-03-10T11:00:00Z")]);
    const deps = makeDeps({
      walk: vi.fn(async () => ({ outcome: "available" as const, waitlistOpen: true })),
    });
    const result = await expireOffers("venue-1", deps, NOW);
    expect(tx.timedWaitlistEntry.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["a"] }, venueId: "venue-1", status: "notified", expiresAt: { lte: NOW } },
      data: { status: "expired" },
    });
    expect(result).toEqual({ expired: 1, offered: ["b"] });
  });
});

describe("endPastDates", () => {
  beforeEach(() => vi.clearAllMocks());

  it("ends open entries whose service date has passed", async () => {
    tx.timedWaitlistEntry.updateMany.mockResolvedValue({ count: 3 });
    const count = await endPastDates("venue-1", "2027-03-14");
    expect(count).toBe(3);
    expect(tx.timedWaitlistEntry.updateMany).toHaveBeenCalledWith({
      where: {
        venueId: "venue-1",
        status: { in: ["waiting", "notified"] },
        serviceDate: { lt: new Date("2027-03-14T00:00:00.000Z") },
      },
      data: { status: "expired" },
    });
  });
});
