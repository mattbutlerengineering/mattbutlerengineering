import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findMany, captureHandledError, currentVenue } = vi.hoisted(() => ({
  findMany: vi.fn(),
  captureHandledError: vi.fn(),
  currentVenue: { id: null as string | null },
}));
vi.mock("@mbe/sentry/node", async (importActual) => ({
  ...(await importActual<object>()),
  captureHandledError,
}));
vi.mock("./database.js", () => ({ prisma: { deposit: { findMany } } }));
vi.mock("./venue-context-store.js", () => ({
  runWithVenueContext: async (venueId: string, work: () => Promise<unknown>) => {
    currentVenue.id = venueId;
    try {
      return await work();
    } finally {
      currentVenue.id = null;
    }
  },
}));

const { DepositConcurrentUpdateError, DepositWrittenOffUncollectableError } =
  await import("./deposit.js");
const { DepositTransitionError } = await import("./deposit-state-machine.js");
const { createCompletedVisitDepositSweeper, releaseVisitDeposit, sweepCompletedVisitDeposits } =
  await import("./completed-visit-deposits.js");

const NOW = new Date("2026-12-29T12:00:00Z");
const row = (id: string) => ({ id, heldAt: NOW, reservation: { updatedAt: NOW } });
const log = { error: vi.fn(), info: vi.fn() };

function setup(venueIds: string[] = ["v1"]) {
  const releasedIn: (string | null)[] = [];
  const deposits = {
    settleVisit: vi.fn(async (_id: string, _options?: object) => {
      releasedIn.push(currentVenue.id);
      return {} as never;
    }),
    confirmVisitCharge: vi.fn(async (_id: string, _actor?: object) => {}),
  };
  return {
    releasedIn,
    deposits,
    deps: { getVenueIds: async () => venueIds, deposits, log, now: () => NOW },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  findMany.mockReset().mockResolvedValue([]);
});

describe("releaseVisitDeposit (#14685)", () => {
  it.each([
    ["another request won the race", new DepositConcurrentUpdateError("dep-1", "refund")],
    ["it is already settled", new DepositTransitionError("refunded", "refunded", [])],
    ["nothing can be charged (#15104)", new DepositWrittenOffUncollectableError("dep-1")],
  ])("treats a deposit as dealt with when %s", async (_why, error) => {
    const { deposits } = setup();
    deposits.settleVisit.mockRejectedValueOnce(error);
    await expect(releaseVisitDeposit(deposits, "dep-1")).resolves.toBe(false);
  });

  it("passes any other failure on", async () => {
    const { deposits } = setup();
    deposits.settleVisit.mockRejectedValueOnce(new Error("stripe unavailable"));
    await expect(releaseVisitDeposit(deposits, "dep-1")).rejects.toThrow("stripe unavailable");
  });
});

describe("sweepCompletedVisitDeposits (#14685)", () => {
  it("releases deposits still held on completed visits, inside each venue's context", async () => {
    const { deps, deposits, releasedIn } = setup(["v1", "v2"]);
    findMany
      .mockResolvedValueOnce([row("dep-1")])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row("dep-2")]);

    await expect(sweepCompletedVisitDeposits(deps)).resolves.toBe(2);

    expect(deposits.settleVisit.mock.calls.map(([id]) => id)).toEqual(["dep-1", "dep-2"]);
    expect(releasedIn).toEqual(["v1", "v2"]);
  });

  it("stops retrying a card hold after three days, since each try is written to the booking history", async () => {
    const { deps } = setup();
    await sweepCompletedVisitDeposits(deps);
    expect(findMany).toHaveBeenNthCalledWith(1, {
      where: {
        status: "held",
        reservation: {
          venueId: "v1",
          status: "COMPLETED",
          updatedAt: { lt: new Date("2026-12-29T11:55:00Z") },
        },
        OR: [
          // A saved card is not held at Stripe: after the window its fee is given up instead.
          { stripePaymentIntentId: null },
          { heldAt: { gte: new Date("2026-12-26T12:00:00Z") } },
          { reservation: { updatedAt: { gte: new Date("2026-12-26T12:00:00Z") } } },
        ],
      },
      orderBy: { heldAt: "asc" },
      take: 50,
      select: { id: true, heldAt: true, reservation: { select: { updatedAt: true } } },
    });
  });

  it("checks recent upgrade-fee charges with Stripe, reporting one it cannot confirm (#14805)", async () => {
    const { deps, deposits } = setup();
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "fee-1" }, { id: "fee-2" }]);
    const err = new Error("still unknown");
    deposits.confirmVisitCharge.mockRejectedValueOnce(err);

    await sweepCompletedVisitDeposits(deps);

    expect(findMany).toHaveBeenLastCalledWith({
      where: {
        status: "partial_refunded",
        upgradeFeeChargedCents: { not: null },
        upgradeFeeCheckedAt: null,
        refundedAt: { lt: new Date("2026-12-29T11:55:00Z") },
        reservation: { venueId: "v1" },
      },
      select: { id: true },
    });
    expect(deposits.confirmVisitCharge.mock.calls.map(([id]) => id)).toEqual(["fee-1", "fee-2"]);
    expect(captureHandledError).toHaveBeenCalledExactlyOnceWith(err, { depositId: "fee-1" });
  });

  it("stops charging a saved card for its upgrade fee after three days, and lets it go (#14805)", async () => {
    const { deps, deposits } = setup();
    const long = new Date("2026-11-01T12:00:00Z");
    findMany.mockResolvedValueOnce([
      { id: "old", heldAt: long, reservation: { updatedAt: new Date("2026-12-26T11:59:00Z") } },
      { id: "new", heldAt: long, reservation: { updatedAt: new Date("2026-12-26T12:01:00Z") } },
    ]);
    await sweepCompletedVisitDeposits(deps);
    expect(deposits.settleVisit.mock.calls.map(([id, options]) => [id, options])).toEqual([
      ["old", expect.objectContaining({ waiveFee: true })],
      ["new", expect.objectContaining({ waiveFee: false })],
    ]);
  });

  it("logs a failed release, reports it to Sentry and goes on with the next deposit", async () => {
    const { deps, deposits } = setup();
    findMany.mockResolvedValueOnce([row("dep-1"), row("dep-2")]);
    const err = new Error("stripe unavailable");
    deposits.settleVisit.mockRejectedValueOnce(err);

    await expect(sweepCompletedVisitDeposits(deps)).resolves.toBe(1);

    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      { err, venueId: "v1", depositId: "dep-1" },
      expect.stringContaining("still held")
    );
    expect(captureHandledError).toHaveBeenCalledExactlyOnceWith(err, { depositId: "dep-1" });
  });

  it("logs a venue that cannot be read and goes on with the next venue", async () => {
    const { deps } = setup(["v1", "v2"]);
    const err = new Error("db down");
    findMany.mockRejectedValueOnce(err).mockResolvedValueOnce([row("dep-2")]);

    await expect(sweepCompletedVisitDeposits(deps)).resolves.toBe(1);

    expect(log.error).toHaveBeenCalledExactlyOnceWith({ err, venueId: "v1" }, expect.any(String));
  });
});

describe("createCompletedVisitDepositSweeper (#14685)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sweeps shortly after start, then every interval, and stops", async () => {
    const { deps } = setup();
    const sweeper = createCompletedVisitDepositSweeper(deps, {
      startupDelayMs: 10,
      intervalMs: 100,
    });
    sweeper.start();
    expect(findMany).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    // Two queries a sweep: deposits still held, and fee charges to confirm.
    expect(findMany).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(findMany).toHaveBeenCalledTimes(4);
    sweeper.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(findMany).toHaveBeenCalledTimes(4);
  });
});
