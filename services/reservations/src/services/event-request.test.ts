import { describe, it, expect, vi, beforeEach } from "vitest";

const tx = {
  $executeRaw: vi.fn(),
  eventRequest: {
    findFirst: vi.fn(),
    create: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
};

vi.mock("./database.js", () => ({
  prisma: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) },
}));
vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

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
  occasion: "Birthday",
  budgetBand: null,
  notes: null,
  status: "NEW",
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  updatedAt: new Date("2026-12-01T10:00:00.000Z"),
};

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

    await eventRequestService.list("venue-1", { status: "NEW", page: 1, pageSize: 25 });

    expect(tx.eventRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { venueId: "venue-1", status: "NEW" } })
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

    const result = await eventRequestService.getById("venue-1", "evr-1");

    expect(result).toMatchObject({ id: "evr-1", partySize: 24, status: "NEW" });
  });
});

describe("eventRequestService.countNew", () => {
  it("counts the venue's NEW requests", async () => {
    tx.eventRequest.count.mockResolvedValue(4);

    expect(await eventRequestService.countNew("venue-1")).toBe(4);
    expect(tx.eventRequest.count).toHaveBeenCalledWith({
      where: { venueId: "venue-1", status: "NEW" },
    });
  });
});
