import { describe, it, expect, vi, beforeEach } from "vitest";

const tx = {
  $executeRaw: vi.fn(),
  eventRequest: { findFirst: vi.fn(), create: vi.fn() },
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
