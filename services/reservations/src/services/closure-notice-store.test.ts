import { describe, it, expect, vi, beforeEach } from "vitest";
import type * as Availability from "@mbe/availability";
import type { NoticeOutcome } from "./closure-notice.js";

const { rebookRequiresDeposit, loadAvailabilitySnapshot, rebookOffers } = vi.hoisted(() => ({
  rebookRequiresDeposit: vi.fn(),
  loadAvailabilitySnapshot: vi.fn(),
  rebookOffers: vi.fn(),
}));

vi.mock("./manage-rebook-deps.js", () => ({ rebookRequiresDeposit }));
vi.mock("./availability-snapshot.js", () => ({ loadAvailabilitySnapshot }));
vi.mock("./database.js", () => ({ prisma: {} }));
vi.mock("@mbe/availability", async (importOriginal) => ({
  ...(await importOriginal<typeof Availability>()),
  rebookOffers,
}));

const { loadNoticeOutcome, loadRebookSlots, listNotifiable, listSummaries, recordDeliveries } =
  await import("./closure-notice-store.js");

const now = new Date("2026-10-20T12:00:00Z");
const slot = new Date("2026-10-22T02:00:00Z");

const outcome = {
  outcomeId: "out_1",
  venueId: "v1",
  reservationId: "res_1",
  action: "cancel",
  deliveries: {},
  rebooked: false,
  closureDate: "2026-10-21",
  message: null,
  startTime: new Date("2026-10-22T01:00:00Z"),
  status: "CONFIRMED",
  endTime: new Date("2026-12-24T21:00:00.000Z"),
  updatedAt: new Date("2026-12-20T10:00:00.000Z"),
  venueAddress: null,
  partySize: 2,
  guestName: "Ana",
  guestEmail: "ana@example.com",
  guestPhone: "+15555550100",
  preference: null,
  refund: null,
  venueName: "Rialto",
  timezone: "America/Los_Angeles",
  originHost: null,
  locale: "en-US",
  experience: false,
} satisfies NoticeOutcome;

describe("loadRebookSlots", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadAvailabilitySnapshot.mockResolvedValue({ snapshot: {} });
    rebookOffers.mockReturnValue({ kind: "offers", slots: [{ start: slot }] });
  });

  it("offers open slots when a rebook needs no deposit", async () => {
    rebookRequiresDeposit.mockResolvedValue(false);
    await expect(loadRebookSlots(outcome, now)).resolves.toEqual([slot]);
    expect(rebookRequiresDeposit).toHaveBeenCalledWith("v1", {
      guestEmail: "ana@example.com",
      guestPhone: "+15555550100",
    });
  });

  it("offers no one-tap slots at a deposit venue, which the rebook route would refuse", async () => {
    rebookRequiresDeposit.mockResolvedValue(true);
    await expect(loadRebookSlots(outcome, now)).resolves.toEqual([]);
    expect(loadAvailabilitySnapshot).not.toHaveBeenCalled();
  });

  it("offers no one-tap slots for an experience, which would come back as a plain table (#14401)", async () => {
    rebookRequiresDeposit.mockResolvedValue(false);
    await expect(loadRebookSlots({ ...outcome, experience: true }, now)).resolves.toEqual([]);
  });
});

// #7892: the closure notice carries the reservation's origin host so the
// email it sends can brand by it.
describe("loadNoticeOutcome", () => {
  function makeRow(reservationOverrides: Record<string, unknown> = {}) {
    return {
      id: "out_1",
      venueId: "v1",
      reservationId: "res_1",
      action: "cancel",
      deliveries: {},
      rebookedReservationId: null,
      dateException: { guestMessage: null },
      availabilityBlock: null,
      venue: { name: "Rialto", ianaTimezone: "America/Los_Angeles" },
      reservation: {
        date: new Date("2026-10-21"),
        startTime: new Date("2026-10-22T01:00:00Z"),
        status: "CANCELLED",
        endTime: new Date("2026-10-22T03:00:00Z"),
        updatedAt: new Date("2026-10-20T10:00:00Z"),
        partySize: 2,
        guestName: "Ana",
        guestEmail: "ana@example.com",
        guestPhone: "+15555550100",
        guest: null,
        deposit: null,
        originHost: null,
        locale: "en-US",
        ...reservationOverrides,
      },
    };
  }

  it("carries the reservation's originHost", async () => {
    const db = {
      closureOutcome: {
        findUnique: vi.fn().mockResolvedValue(makeRow({ originHost: "eat-sheet.com" })),
      },
    };
    const result = await loadNoticeOutcome("out_1", db as never);
    expect(result?.originHost).toBe("eat-sheet.com");
  });

  it("carries what the calendar file needs (#14724)", async () => {
    const address = {
      line1: "1 Oak St",
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };
    const row = { ...makeRow(), venue: { ...makeRow().venue, settings: { profile: { address } } } };
    const db = { closureOutcome: { findUnique: vi.fn().mockResolvedValue(row) } };
    const result = await loadNoticeOutcome("out_1", db as never);
    expect(result).toMatchObject({
      status: "CANCELLED",
      endTime: new Date("2026-10-22T03:00:00Z"),
      updatedAt: new Date("2026-10-20T10:00:00Z"),
      venueAddress: "1 Oak St, Portland, OR 97201, US",
    });
  });

  it("is null for a booking with no origin", async () => {
    const db = { closureOutcome: { findUnique: vi.fn().mockResolvedValue(makeRow()) } };
    const result = await loadNoticeOutcome("out_1", db as never);
    expect(result?.originHost).toBeNull();
  });

  it.each([
    [{ id: "golden" }, true],
    [null, false],
  ])("knows whether the booking was for an experience (%j)", async (experience, expected) => {
    const db = {
      closureOutcome: { findUnique: vi.fn().mockResolvedValue(makeRow({ experience })) },
    };
    const result = await loadNoticeOutcome("out_1", db as never);
    expect(result?.experience).toBe(expected);
  });

  // #8388: the notice is written in the language the guest booked in.
  it.each([
    ["fr-CA", "fr-CA"],
    ["es-MX", "es-MX"],
    ["en-US", "en-US"],
    ["tlh", "en-US"],
  ])("reads the reservation's locale %s as notice language %s", async (stored, expected) => {
    const db = {
      closureOutcome: { findUnique: vi.fn().mockResolvedValue(makeRow({ locale: stored })) },
    };
    const result = await loadNoticeOutcome("out_1", db as never);
    expect(result?.locale).toBe(expected);
  });

  // #8131: the notice promises what the closure recorded it owed: the outcome's `refund` says
  // whether, its `refundCents` says how much. Both are written with the row, so they read the
  // same before and after the refund job moves the deposit on (held -> refunded, a webhook
  // lifting postCaptureRefundCents), and on every retry of the notice job.
  describe("refund promise (#8131)", () => {
    const deposit = (over: Record<string, unknown> = {}) => ({
      amountCents: 4000,
      currency: "usd",
      status: "applied",
      stripePaymentIntentId: "pi_1",
      refundAmountCents: null,
      postCaptureRefundCents: null,
      ...over,
    });
    const refundOf = async (
      outcome: { refund: string; refundCents?: number | null },
      dep: Record<string, unknown> | null
    ) => {
      const row = { ...makeRow({ deposit: dep }), refundCents: null, ...outcome };
      const db = { closureOutcome: { findUnique: vi.fn().mockResolvedValue(row) } };
      return (await loadNoticeOutcome("out_1", db as never))?.refund;
    };

    it.each(["held", "pending", "refunded", "applied", "forfeited", "partial_refunded"])(
      "promises nothing when the outcome recorded none, whatever the deposit status (%s)",
      async (status) => {
        expect(await refundOf({ refund: "none" }, deposit({ status }))).toBeNull();
      }
    );

    it("promises nothing for a card that was only saved, never charged (#14351)", async () => {
      expect(
        await refundOf(
          { refund: "pending", refundCents: 4000 },
          deposit({ status: "held", stripePaymentIntentId: null })
        )
      ).toBeNull();
    });

    it.each(["pending", "done", "failed"])(
      "promises the stored amount once the job has moved the deposit on (outcome %s)",
      async (refund) => {
        expect(
          await refundOf({ refund, refundCents: 4000 }, deposit({ status: "refunded" }))
        ).toEqual({ amountCents: 4000, currency: "usd" });
      }
    );

    it("promises the part still owed after a dashboard refund, before the job runs", async () => {
      expect(
        await refundOf(
          { refund: "pending", refundCents: 2500 },
          deposit({ postCaptureRefundCents: 1500 })
        )
      ).toEqual({ amountCents: 2500, currency: "usd" });
    });

    it("promises that same part after the job: the closure's own refund now sits in postCaptureRefundCents", async () => {
      expect(
        await refundOf(
          { refund: "done", refundCents: 2500 },
          deposit({ postCaptureRefundCents: 4000 })
        )
      ).toEqual({ amountCents: 2500, currency: "usd" });
    });

    it("promises nothing when the stored amount is zero", async () => {
      expect(await refundOf({ refund: "pending", refundCents: 0 }, deposit())).toBeNull();
    });

    it("promises nothing for a pending deposit that never reached Stripe, even on a row stored as pending", async () => {
      expect(
        await refundOf(
          { refund: "pending", refundCents: 4000 },
          deposit({ status: "pending", stripePaymentIntentId: null })
        )
      ).toBeNull();
    });

    it("estimates the amount for a row from before refundCents existed", async () => {
      expect(
        await refundOf({ refund: "pending" }, deposit({ postCaptureRefundCents: 1500 }))
      ).toEqual({ amountCents: 2500, currency: "usd" });
    });

    it("promises the deposit for a row from before refundCents existed once the job is done: the closure's own refund is already off the row", async () => {
      expect(await refundOf({ refund: "done" }, deposit({ postCaptureRefundCents: 4000 }))).toEqual(
        { amountCents: 4000, currency: "usd" }
      );
    });

    it("promises nothing when there is no deposit", async () => {
      expect(await refundOf({ refund: "pending", refundCents: 4000 }, null)).toBeNull();
    });
  });
});

describe("listSummaries", () => {
  const row = (id: string, action: string, startTime: Date) => ({
    id,
    dateExceptionId: "r1",
    availabilityBlockId: null,
    action,
    deliveries: {},
    rebookedReservationId: null,
    refund: "none",
    reservation: { guestName: id, startTime, deposit: null },
  });

  it("counts the cancelled guests a reopen notice can still reach, apart from all cancelled", async () => {
    const ahead = new Date(now.getTime() + 86_400_000);
    const over = new Date(now.getTime() - 86_400_000);
    const db = {
      closureOutcome: {
        findMany: vi.fn(async () => [
          row("a", "cancel", ahead),
          row("b", "cancel", over),
          row("c", "cancel", over),
          row("d", "keep_notify", ahead),
        ]),
      },
    };

    const [summary] = await listSummaries("v1", now, db as never);

    expect(summary).toMatchObject({ ruleId: "r1", cancelled: 3, upcomingCancelled: 1 });
  });
});

// recordDeliveries is the sole write path for a closure's per-channel delivery status
// (closure-notice.ts's `deps.record`), read back by `isOnCallList` and `summarizeOutcomes`
// to decide who still needs a notice. Nothing else in this suite exercises the real
// `closureOutcome.update` call it makes.
describe("recordDeliveries", () => {
  it("writes the deliveries onto the outcome row by id", async () => {
    const db = { closureOutcome: { update: vi.fn().mockResolvedValue(undefined) } };

    await recordDeliveries("out_1", { email: "sent", sms: "skipped" }, db as never);

    expect(db.closureOutcome.update).toHaveBeenCalledWith({
      where: { id: "out_1" },
      data: { deliveries: { email: "sent", sms: "skipped" } },
    });
  });

  it("writes the reopen notice's statuses nested under reopen, leaving the closure notice's own untouched", async () => {
    const db = { closureOutcome: { update: vi.fn().mockResolvedValue(undefined) } };

    await recordDeliveries(
      "out_1",
      { email: "sent", sms: "failed", reopen: { email: "sent" } },
      db as never
    );

    expect(db.closureOutcome.update).toHaveBeenCalledWith({
      where: { id: "out_1" },
      data: { deliveries: { email: "sent", sms: "failed", reopen: { email: "sent" } } },
    });
  });
});

describe("listNotifiable", () => {
  const find = (rows: { id: string }[] = [{ id: "o1" }]) => ({
    closureOutcome: { findMany: vi.fn(async () => rows) },
  });

  it("tells a cancelled guest to rebook only a booking that has not yet started (#7975)", async () => {
    const db = find();
    await expect(listNotifiable("v1", "r1", "reopened", now, db as never)).resolves.toEqual([
      { outcomeId: "o1" },
    ]);
    expect(db.closureOutcome.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          action: "cancel",
          reservation: { startTime: { gt: now } },
        }),
      })
    );
  });

  it("leaves the closure notice to everyone but a silent keep, whatever the date", async () => {
    const db = find();
    await listNotifiable("v1", "r1", "closure", now, db as never);
    expect(db.closureOutcome.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          venueId: "v1",
          OR: [{ dateExceptionId: "r1" }, { availabilityBlockId: "r1" }],
          action: { not: "keep_silent" },
        },
      })
    );
  });
});
