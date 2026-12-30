import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tx = {
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  eventRequest: { findFirst: vi.fn(), update: vi.fn() },
  eventProposal: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  reservation: {
    findFirst: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  },
  reservationEvent: { create: vi.fn() },
  table: { findMany: vi.fn() },
};

vi.mock("./database.js", () => ({
  prisma: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) },
}));
vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

import { eventProposalService } from "./eventProposal.js";

const request = {
  id: "evr-1",
  venueId: "v1",
  partySize: 24,
  status: "NEW",
  guestName: "Ada",
  guestEmail: "ada@example.com",
  requestedDate: new Date("2027-03-14T00:00:00Z"),
  locale: "fr-CA",
  startTime: null,
  endTime: null,
  venue: { name: "Demo Bistro", ianaTimezone: "America/New_York", currencyCode: "USD" },
};
/** 6 PM in New York on the requested date: the assumed evening window is still open. */
const EVENING_OF = new Date("2027-03-14T22:00:00Z");
const body = { tableIds: ["t1", "t2", "t3"], pricePerHeadCents: 9000, depositCents: 50_000 };
const tables = [
  { id: "t1", capacity: 8 },
  { id: "t2", capacity: 8 },
  { id: "t3", capacity: 6 },
];

function row(over: Record<string, unknown> = {}) {
  return {
    id: "evp-1",
    requestId: "evr-1",
    arrangement: { tableIds: ["t1", "t2", "t3"] },
    seatCount: 22,
    startTime: null,
    endTime: null,
    menuId: null,
    pricePerHeadCents: 9000,
    minimumSpendCents: null,
    depositCents: 50_000,
    status: "DRAFT",
    expiresAt: null,
    acceptedAt: null,
    declineNote: null,
    createdAt: new Date("2026-12-12T10:00:00Z"),
    ...over,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T12:00:00Z") });
});
afterEach(() => vi.useRealTimers());

describe("eventProposalService.save", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.eventRequest.findFirst.mockResolvedValue(request);
    tx.table.findMany.mockResolvedValue(tables);
    tx.eventProposal.findFirst.mockResolvedValue(null);
    tx.eventProposal.create.mockResolvedValue(row());
  });

  it("stores the arrangement with a live seat count summed from the tables", async () => {
    const result = await eventProposalService.save("v1", "evr-1", body);

    expect(result).toEqual({ ok: true, proposal: expect.objectContaining({ seatCount: 22 }) });
    expect(tx.eventProposal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venueId: "v1",
          requestId: "evr-1",
          seatCount: 22,
          arrangement: { tableIds: ["t1", "t2", "t3"] },
        }),
      })
    );
  });

  it("counts the most each table takes, like booking and seating (#14538)", async () => {
    tx.table.findMany.mockResolvedValue([
      { id: "t1", capacity: 8, maxCovers: 10 },
      { id: "t2", capacity: 8, maxCovers: null },
      { id: "t3", capacity: 6, maxCovers: 7 },
    ]);
    await eventProposalService.save("v1", "evr-1", body);
    expect(tx.eventProposal.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ seatCount: 25 }) })
    );
  });

  it("looks tables up by this venue and active only", async () => {
    await eventProposalService.save("v1", "evr-1", body);
    expect(tx.table.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: body.tableIds }, venueId: "v1", isActive: true },
      })
    );
  });

  it("locks proposals in id order before the request row so saves serialize with accepts", async () => {
    await eventProposalService.save("v1", "evr-1", body);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    const firstLockSql = String(tx.$queryRaw.mock.calls[0]?.[0]?.[0] ?? "");
    const secondLockSql = String(tx.$queryRaw.mock.calls[1]?.[0]?.[0] ?? "");
    expect(firstLockSql).toContain("event_proposals");
    expect(secondLockSql).toContain("event_requests");
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[1] ?? Infinity
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      tx.eventProposal.findFirst.mock.invocationCallOrder[0] ?? Infinity
    );
  });

  it("is a not_found when the request is another venue's or unknown", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(null);
    expect(await eventProposalService.save("v1", "nope", body)).toEqual({
      ok: false,
      reason: "request_not_found",
    });
  });

  it("refuses a table from another venue or an inactive/deleted one", async () => {
    tx.table.findMany.mockResolvedValue(tables.slice(0, 2));
    expect(await eventProposalService.save("v1", "evr-1", body)).toEqual({
      ok: false,
      reason: "invalid_tables",
    });
    expect(tx.eventProposal.create).not.toHaveBeenCalled();
  });

  it("refuses a deposit above the total price", async () => {
    // 24 guests x $90 = $2,160 total.
    expect(
      await eventProposalService.save("v1", "evr-1", { ...body, depositCents: 216_001 })
    ).toEqual({ ok: false, reason: "deposit_exceeds_total" });
  });

  it("refuses a deposit in a currency we do not charge, not a proposal without one (#15104)", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({ ...request, venue: { currencyCode: "KWD" } });
    expect(await eventProposalService.save("v1", "evr-1", { ...body, depositCents: 100 })).toEqual({
      ok: false,
      reason: "deposit_currency_unsupported",
    });
    expect(
      await eventProposalService.save("v1", "evr-1", { ...body, depositCents: 0 })
    ).toMatchObject({ ok: true });
  });

  it("refuses any deposit when no price or minimum spend is set", async () => {
    tx.table.findMany.mockResolvedValue([tables[0]]);
    expect(
      await eventProposalService.save("v1", "evr-1", { tableIds: ["t1"], depositCents: 100 })
    ).toEqual({ ok: false, reason: "deposit_exceeds_total" });
  });

  it("allows a seat count below the party size (the builder warns)", async () => {
    tx.table.findMany.mockResolvedValue([tables[0]]);
    tx.eventProposal.create.mockResolvedValue(row({ seatCount: 8 }));
    const result = await eventProposalService.save("v1", "evr-1", { ...body, tableIds: ["t1"] });
    expect(result.ok).toBe(true);
  });

  it("revises the open proposal in place and drops a sent link", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(row({ status: "SENT" }));
    tx.eventProposal.update.mockResolvedValue(row());

    const result = await eventProposalService.save("v1", "evr-1", body);

    expect(result.ok).toBe(true);
    expect(tx.eventProposal.create).not.toHaveBeenCalled();
    expect(tx.eventProposal.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "evp-1" },
        data: expect.objectContaining({ status: "DRAFT", tokenHash: null, eventId: null }),
      })
    );
  });

  it("cancels pending event holds and clears eventId when revising a proposal with an active hold", async () => {
    const pendingReservation = {
      id: "r1",
      venueId: "v1",
      eventId: "evt_old",
      status: "PENDING",
      tableId: "t1",
      date: new Date("2027-01-15"),
      startTime: new Date("2027-01-15T23:00:00Z"),
      endTime: new Date("2027-01-16T03:00:00Z"),
      partySize: 8,
    };
    tx.eventProposal.findFirst.mockResolvedValue(row({ status: "SENT", eventId: "evt_old" }));
    tx.reservation.findMany.mockResolvedValue([pendingReservation]);
    tx.eventProposal.update.mockResolvedValue(row({ eventId: null }));

    const result = await eventProposalService.save("v1", "evr-1", body);

    expect(result.ok).toBe(true);
    expect(tx.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", status: "PENDING" },
      data: { status: "CANCELLED", cancellationReason: "event_proposal_revised" },
    });
    expect(tx.reservationEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.eventProposal.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "evp-1" },
        data: expect.objectContaining({
          status: "DRAFT",
          tokenHash: null,
          expiresAt: null,
          eventId: null,
        }),
      })
    );
    // Staff still need the guest's note while they revise.
    expect(tx.eventProposal.update.mock.calls[0]![0].data).not.toHaveProperty("declineNote");
  });

  it("is a conflict to revise after the guest accepted", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(row({ status: "ACCEPTED" }));
    expect(await eventProposalService.save("v1", "evr-1", body)).toEqual({
      ok: false,
      reason: "already_accepted",
    });
    expect(tx.eventProposal.update).not.toHaveBeenCalled();
  });
});

describe("eventProposalService.send", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.eventRequest.findFirst.mockResolvedValue(request);
    tx.eventProposal.findFirst.mockResolvedValue(row());
    tx.eventProposal.updateMany.mockResolvedValue({ count: 1 });
    tx.eventProposal.findUniqueOrThrow.mockResolvedValue(row({ status: "SENT" }));
    tx.table.findMany.mockResolvedValue(tables);
  });

  it("refuses to send when a table was deactivated since the save", async () => {
    tx.table.findMany.mockResolvedValue(tables.slice(0, 2));
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "invalid_tables",
    });
    expect(tx.table.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["t1", "t2", "t3"] }, venueId: "v1", isActive: true },
      })
    );
    expect(tx.eventProposal.updateMany).not.toHaveBeenCalled();
    expect(tx.eventRequest.update).not.toHaveBeenCalled();
  });

  it("refuses to send for a closed request", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({ ...request, status: "ACCEPTED" });
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "request_closed",
    });
  });

  it("refuses a link for an event that has already started, on the venue's clock", async () => {
    vi.setSystemTime(EVENING_OF);
    tx.eventRequest.findFirst.mockResolvedValue({
      ...request,
      startTime: "17:30",
      endTime: "22:00",
    });
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "event_passed",
    });
    expect(tx.eventProposal.updateMany).not.toHaveBeenCalled();
  });

  it("still links an event later the same day", async () => {
    vi.setSystemTime(EVENING_OF);
    tx.eventRequest.findFirst.mockResolvedValue({
      ...request,
      startTime: "19:00",
      endTime: "22:00",
    });
    expect((await eventProposalService.send("v1", "evr-1", "evp-1")).ok).toBe(true);
  });

  it("returns the link once and persists only its hash", async () => {
    const result = await eventProposalService.send("v1", "evr-1", "evp-1");

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    const token = result.link.split("/p/")[1] ?? "";
    expect(token.length).toBeGreaterThanOrEqual(32);
    const data = tx.eventProposal.updateMany.mock.calls[0]?.[0].data;
    expect(data.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(data)).not.toContain(token);
    expect(data.status).toBe("SENT");
    expect(data.expiresAt).toBeInstanceOf(Date);
  });

  it("returns what the guest email needs to the caller that claimed the draft", async () => {
    const result = await eventProposalService.send("v1", "evr-1", "evp-1");

    expect(result).toMatchObject({
      notice: {
        guestEmail: "ada@example.com",
        guestName: "Ada",
        venueName: "Demo Bistro",
        requestedDate: "2027-03-14",
        partySize: 24,
        locale: "fr-CA",
      },
    });
  });

  it("only claims a draft, so a replay cannot mint a second link", async () => {
    await eventProposalService.send("v1", "evr-1", "evp-1");
    expect(tx.eventProposal.updateMany.mock.calls[0]?.[0].where).toEqual({
      id: "evp-1",
      venueId: "v1",
      status: "DRAFT",
    });
  });

  it("is a conflict when another send already claimed the draft", async () => {
    tx.eventProposal.updateMany.mockResolvedValue({ count: 0 });
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "already_sent",
    });
    expect(tx.eventRequest.update).not.toHaveBeenCalled();
  });

  it.each(["DECLINED", "EXPIRED"])("refuses to send for a %s request", async (status) => {
    tx.eventRequest.findFirst.mockResolvedValue({ ...request, status });
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "request_closed",
    });
    expect(tx.eventProposal.updateMany).not.toHaveBeenCalled();
    expect(tx.eventRequest.update).not.toHaveBeenCalled();
  });

  it("sends a revision after the guest asked for changes (#14545)", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({ ...request, status: "CHANGES_REQUESTED" });
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toMatchObject({ ok: true });
    expect(tx.eventProposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ declineNote: null }) })
    );
  });

  it("moves the request to PROPOSED", async () => {
    await eventProposalService.send("v1", "evr-1", "evp-1");
    expect(tx.eventRequest.update).toHaveBeenCalledWith({
      where: { id: "evr-1" },
      data: { status: "PROPOSED" },
    });
  });

  it("is not_found for an unknown proposal", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(null);
    expect(await eventProposalService.send("v1", "evr-1", "x")).toEqual({
      ok: false,
      reason: "proposal_not_found",
    });
  });

  it("is not_found when the request is another venue's", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(null);
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "proposal_not_found",
    });
  });

  it("is a conflict after the guest accepted", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(row({ status: "ACCEPTED" }));
    expect(await eventProposalService.send("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "already_accepted",
    });
  });
});

describe("eventProposalService.listByRequest", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns null if the request is not in the venue", async () => {
    tx.eventRequest.findFirst.mockResolvedValue(null);
    expect(await eventProposalService.listByRequest("v1", "nope")).toBeNull();
  });

  it("returns proposals for the request newest first with time windows", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({ id: "evr-1" });
    tx.eventProposal.findMany.mockResolvedValue([
      row({ startTime: "18:00", endTime: "22:00", status: "SENT" }),
    ]);

    const result = await eventProposalService.listByRequest("v1", "evr-1");
    expect(result).toHaveLength(1);
    expect(result?.[0]).toMatchObject({ startTime: "18:00", endTime: "22:00", status: "SENT" });
  });
});

describe("eventProposalService.reissueLink", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.eventRequest.findFirst.mockResolvedValue({ ...request, status: "PROPOSED" });
    tx.eventProposal.findFirst.mockResolvedValue(row({ status: "SENT", eventId: null }));
    tx.eventProposal.updateMany.mockResolvedValue({ count: 1 });
    tx.eventProposal.findUniqueOrThrow.mockResolvedValue(row({ status: "SENT", eventId: null }));
    tx.reservation.findFirst.mockResolvedValue(null);
    tx.table.findMany.mockResolvedValue(tables);
  });

  it("locks the proposal FOR UPDATE, rotates tokenHash, and returns a fresh link for a SENT proposal", async () => {
    const result = await eventProposalService.reissueLink("v1", "evr-1", "evp-1");
    expect(result.ok).toBe(true);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    if (!result.ok) return;
    const token = result.link.split("/p/")[1] ?? "";
    expect(token.length).toBeGreaterThanOrEqual(32);
    const data = tx.eventProposal.updateMany.mock.calls[0]?.[0].data;
    expect(data.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
  });

  it("refuses rotation when a guest has an active acceptance hold in flight", async () => {
    tx.eventProposal.findUniqueOrThrow.mockResolvedValueOnce(
      row({ status: "SENT", eventId: "evt_live" })
    );
    tx.reservation.findFirst.mockResolvedValueOnce({ id: "res-hold-1" });

    expect(await eventProposalService.reissueLink("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "acceptance_in_progress",
    });
    expect(tx.eventProposal.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a link for an event that has already started, on the venue's clock", async () => {
    vi.setSystemTime(EVENING_OF);
    tx.eventRequest.findFirst.mockResolvedValue({
      ...request,
      startTime: "17:30",
      endTime: "22:00",
    });
    expect(await eventProposalService.reissueLink("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "event_passed",
    });
    expect(tx.eventProposal.updateMany).not.toHaveBeenCalled();
  });

  it("still links an event later the same day", async () => {
    vi.setSystemTime(EVENING_OF);
    tx.eventRequest.findFirst.mockResolvedValue({
      ...request,
      startTime: "19:00",
      endTime: "22:00",
    });
    expect((await eventProposalService.reissueLink("v1", "evr-1", "evp-1")).ok).toBe(true);
  });

  it("refuses non-SENT proposals", async () => {
    tx.eventProposal.findUniqueOrThrow.mockResolvedValueOnce(row({ status: "DRAFT" }));
    expect(await eventProposalService.reissueLink("v1", "evr-1", "evp-1")).toEqual({
      ok: false,
      reason: "not_sent",
    });
  });
});
