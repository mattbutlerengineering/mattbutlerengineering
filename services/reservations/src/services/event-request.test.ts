import { describe, it, expect, vi, beforeEach } from "vitest";

const tx = {
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  eventRequest: {
    findFirst: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  eventProposal: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  reservation: {
    findMany: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  },
  reservationEvent: {
    create: vi.fn(),
  },
  venue: {
    findUnique: vi.fn(async () => ({ ianaTimezone: "America/New_York", currencyCode: "USD" })),
  },
};

vi.mock("./database.js", () => ({
  prisma: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) },
}));
vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));
const dispatch = vi.hoisted(() => vi.fn());
const stageBigTableEmail = vi.hoisted(() => vi.fn(async () => dispatch));
vi.mock("./big-table-jobs.js", () => ({ stageBigTableEmail }));

import { eventRequestService } from "./event-request.js";

const input = {
  venueId: "venue-1",
  guestName: "Ada",
  guestEmail: "Ada@Example.com",
  partySize: 24,
  requestedDate: "2027-03-14",
};

describe("eventRequestService.create", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stores a new row under the venue when none was submitted moments ago", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(null);
    tx.eventRequest.create.mockResolvedValue({ id: "evr-1", status: "NEW" });

    const result = await eventRequestService.create(input);

    expect(result).toEqual({ request: { id: "evr-1", status: "NEW" }, created: true });
    expect(tx.eventRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venueId: "venue-1",
          guestEmail: "ada@example.com",
          requestedDate: new Date("2027-03-14T00:00:00.000Z"),
        }),
      })
    );
  });

  it("returns the existing row instead of writing a duplicate", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({ id: "evr-1", status: "NEW" });

    const result = await eventRequestService.create(input);

    expect(result).toEqual({ request: { id: "evr-1", status: "NEW" }, created: false });
    expect(tx.eventRequest.create).not.toHaveBeenCalled();
  });

  it("serializes concurrent identical submissions behind an advisory lock", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(null);
    tx.eventRequest.create.mockResolvedValue({ id: "evr-1", status: "NEW" });

    await eventRequestService.create(input);

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

const row = {
  id: "evr-1",
  venueId: "venue-1",
  guestName: "Ada",
  guestEmail: "ada@example.com",
  guestPhone: null,
  partySize: 24,
  requestedDate: new Date("2027-03-14T00:00:00.000Z"),
  startTime: "18:00",
  endTime: "22:00",
  occasion: "Birthday",
  budgetBand: null,
  notes: null,
  status: "NEW",
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  updatedAt: new Date("2026-12-01T10:00:00.000Z"),
};

const now = new Date("2026-12-02T12:00:00.000Z");
const today = new Date("2026-12-02T00:00:00.000Z");

describe("eventRequestService.list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scopes to the venue, newest first, one page at a time, as wire values", async () => {
    tx.eventRequest.findMany.mockResolvedValue([row]);
    tx.eventRequest.count.mockResolvedValue(120);

    const result = await eventRequestService.list("venue-1", { page: 3, pageSize: 25 });

    expect(tx.eventRequest.findMany).toHaveBeenCalledWith({
      where: { venueId: "venue-1" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: 50,
      take: 25,
    });
    expect(result.meta).toEqual({ page: 3, pageSize: 25, total: 120 });
    expect(result.data[0]).toMatchObject({
      id: "evr-1",
      requestedDate: "2027-03-14",
      createdAt: "2026-12-01T10:00:00.000Z",
    });
    expect(result.data[0]).not.toHaveProperty("venueId");
  });

  it("filters by status when given", async () => {
    tx.eventRequest.findMany.mockResolvedValue([]);
    tx.eventRequest.count.mockResolvedValue(0);

    await eventRequestService.list("venue-1", { status: "NEW", page: 1, pageSize: 25 }, now);

    expect(tx.eventRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { venueId: "venue-1", status: "NEW", requestedDate: { gte: today } },
      })
    );
  });
});

describe("eventRequestService.getById", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("looks the row up by id AND venue, so another venue's id is not found", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(null);

    const result = await eventRequestService.getById("venue-1", "evr-other");

    expect(result).toBeNull();
    expect(tx.eventRequest.findFirst).toHaveBeenCalledWith({
      where: { id: "evr-other", venueId: "venue-1" },
    });
  });

  it("returns the wire shape for the venue's own row", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(row);

    const result = await eventRequestService.getById("venue-1", "evr-1", now);

    expect(result).toMatchObject({ id: "evr-1", partySize: 24, status: "NEW" });
  });
});

describe("eventRequestService.countNew", () => {
  it("counts the venue's NEW requests", async () => {
    tx.eventRequest.count.mockResolvedValue(4);

    expect(await eventRequestService.countNew("venue-1", now)).toBe(4);
    expect(tx.eventRequest.count).toHaveBeenCalledWith({
      where: { venueId: "venue-1", status: "NEW", requestedDate: { gte: today } },
    });
  });
});

describe("eventRequestService.createByStaff", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates a staff inquiry with time window and returns wire summary", async () => {
    tx.eventRequest.create.mockResolvedValue(row);
    const created = await eventRequestService.createByStaff({
      ...input,
      startTime: "18:00",
      endTime: "22:00",
    });

    expect(created).toMatchObject({
      id: "evr-1",
      startTime: "18:00",
      endTime: "22:00",
      status: "NEW",
    });
  });
});

describe("eventRequestService.pipeline", () => {
  beforeEach(() => vi.clearAllMocks());

  it("aggregates NEW, PROPOSED, and ACCEPTED counts and revenue cents from proposals and budget bands", async () => {
    tx.eventRequest.findMany.mockResolvedValue([
      { status: "NEW", partySize: 20, budgetBand: "1k_to_2_5k", proposals: [] },
      {
        status: "PROPOSED",
        partySize: 24,
        budgetBand: null,
        proposals: [{ pricePerHeadCents: 10_000, minimumSpendCents: 200_000 }],
      },
      {
        status: "CHANGES_REQUESTED",
        partySize: 10,
        budgetBand: null,
        proposals: [{ pricePerHeadCents: 10_000, minimumSpendCents: null }],
      },
      {
        status: "ACCEPTED",
        partySize: 30,
        budgetBand: "over_5k",
        proposals: [{ pricePerHeadCents: null, minimumSpendCents: 500_000 }],
      },
    ]);

    const summary = await eventRequestService.pipeline("venue-1");

    expect(summary).toEqual({
      newCount: 1,
      newRevenueCents: 175_000,
      proposedCount: 2,
      proposedRevenueCents: 340_000,
      acceptedCount: 1,
      acceptedRevenueCents: 500_000,
      totalRevenueCents: 1_015_000,
    });
  });

  it("leaves out an accepted event once none of its tables is still booked (#15124)", async () => {
    const accepted = (eventId: string | null, cents: number) => ({
      status: "ACCEPTED",
      partySize: 30,
      budgetBand: null,
      proposals: [{ pricePerHeadCents: null, minimumSpendCents: cents, eventId }],
    });
    tx.eventRequest.findMany.mockResolvedValue([
      accepted("evt-cancelled", 100_000),
      accepted("evt-booked", 20_000),
      // Never linked to its bookings, so nothing says it was cancelled.
      accepted(null, 3_000),
    ]);
    tx.reservation.findMany.mockResolvedValue([{ eventId: "evt-booked" }]);

    expect(await eventRequestService.pipeline("venue-1")).toMatchObject({
      acceptedCount: 2,
      acceptedRevenueCents: 23_000,
      totalRevenueCents: 23_000,
    });
    expect(tx.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          venueId: "venue-1",
          eventId: { in: ["evt-cancelled", "evt-booked"] },
          status: { in: ["CONFIRMED", "COMPLETED"] },
        },
      })
    );
  });

  it.each([
    ["JPY", 6_000],
    ["USD", 600_000],
    ["KWD", 6_000_000],
  ])("estimates a budget band in %s minor units", async (currencyCode, expected) => {
    tx.venue.findUnique.mockResolvedValue({ ianaTimezone: "America/New_York", currencyCode });
    tx.eventRequest.findMany.mockResolvedValue([
      { status: "NEW", partySize: 20, budgetBand: "over_5k", proposals: [] },
    ]);

    const summary = await eventRequestService.pipeline("venue-1");

    expect(summary.newRevenueCents).toBe(expected);
  });
});

describe("eventRequestService.decline", () => {
  beforeEach(() => vi.clearAllMocks());

  it("declines open request and its open proposals", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(row);
    tx.eventRequest.findUniqueOrThrow.mockResolvedValue(row);
    tx.eventProposal.findMany.mockResolvedValue([{ id: "evp-1", eventId: null }]);
    tx.eventProposal.updateMany.mockResolvedValue({ count: 1 });
    tx.eventRequest.update.mockResolvedValue({ ...row, status: "DECLINED" });

    const result = await eventRequestService.decline("venue-1", "evr-1");

    expect(result).toEqual({ ok: true, request: expect.objectContaining({ status: "DECLINED" }) });
    expect(tx.eventProposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { venueId: "venue-1", requestId: "evr-1", id: { in: ["evp-1"] } },
        data: { status: "DECLINED", eventId: null },
      })
    );
    expect(tx.eventProposal.findMany.mock.calls[0]![0].where.status.in).toContain(
      "CHANGES_REQUESTED"
    );
  });

  it("emails the guest about a staff decline", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(row);
    tx.eventRequest.findUniqueOrThrow.mockResolvedValue(row);
    tx.eventProposal.findMany.mockResolvedValue([]);
    tx.eventRequest.update.mockResolvedValue({ ...row, status: "DECLINED" });

    // Still 14 March, the event's date, in New York.
    await eventRequestService.decline("venue-1", "evr-1", new Date("2027-03-15T02:00:00.000Z"));

    expect(stageBigTableEmail).toHaveBeenCalledExactlyOnceWith(
      tx,
      "request-declined",
      "venue-1",
      "evr-1"
    );
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("closes a request whose date has passed without emailing the guest (#14855)", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(row);
    tx.eventRequest.findUniqueOrThrow.mockResolvedValue(row);
    tx.eventProposal.findMany.mockResolvedValue([]);
    tx.eventRequest.update.mockResolvedValue({ ...row, status: "DECLINED" });

    const result = await eventRequestService.decline(
      "venue-1",
      "evr-1",
      new Date("2027-03-15T12:00:00.000Z")
    );

    expect(result).toEqual({ ok: true, request: expect.objectContaining({ status: "DECLINED" }) });
    expect(stageBigTableEmail).not.toHaveBeenCalled();
  });

  it("emails nothing when the request was already declined", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({ ...row, status: "DECLINED" });
    tx.eventRequest.findUniqueOrThrow.mockResolvedValue({ ...row, status: "DECLINED" });

    await eventRequestService.decline("venue-1", "evr-1");

    expect(stageBigTableEmail).not.toHaveBeenCalled();
  });

  it("refuses to decline an already accepted request", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({ ...row, status: "ACCEPTED" });
    tx.eventRequest.findUniqueOrThrow.mockResolvedValue({ ...row, status: "ACCEPTED" });

    expect(await eventRequestService.decline("venue-1", "evr-1")).toEqual({
      ok: false,
      reason: "already_accepted",
    });
  });

  it("returns not_found for an unknown id", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(null);
    expect(await eventRequestService.decline("venue-1", "missing")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
