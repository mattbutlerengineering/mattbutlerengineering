import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Reservation } from "@mbe/types";

const {
  getPolicyById,
  getById,
  findByEmail,
  findByPhone,
  assessGuestReliability,
  closureOutcomeFindFirst,
  reservationFindUnique,
} = vi.hoisted(() => ({
  getPolicyById: vi.fn(),
  getById: vi.fn(),
  findByEmail: vi.fn(),
  findByPhone: vi.fn(),
  assessGuestReliability: vi.fn(),
  closureOutcomeFindFirst: vi.fn(),
  reservationFindUnique: vi.fn(),
}));

vi.mock("./venue.js", () => ({ venueService: { getPolicyById, getById } }));
vi.mock("./guest.js", () => ({ guestService: { findByEmail, findByPhone } }));
vi.mock("./guest-reliability.js", () => ({ assessGuestReliability }));
vi.mock("./database.js", () => ({
  prisma: {
    closureOutcome: { findFirst: closureOutcomeFindFirst },
    reservation: { findUnique: reservationFindUnique },
  },
}));

const { rebookRequiresDeposit, defaultRebookDeps } = await import("./manage-rebook-deps.js");

const reservation = {
  id: "res_1",
  guestEmail: "ana@example.com",
  guestPhone: "+15555550100",
} as unknown as Reservation;

describe("rebookRequiresDeposit (the closure rebook's money rule)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getById.mockResolvedValue({ settings: null });
    findByEmail.mockResolvedValue({ id: "g1" });
  });

  it("needs no deposit when no deposit amount is configured, even if enabled", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: null, depositEnabled: true });
    await expect(rebookRequiresDeposit("v1", reservation)).resolves.toBe(false);
  });

  it("needs a deposit when the venue policy is enabled", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: 2000, depositEnabled: true });
    await expect(rebookRequiresDeposit("v1", reservation)).resolves.toBe(true);
    expect(assessGuestReliability).not.toHaveBeenCalled();
  });

  it("needs a deposit for a risky guest when the policy is off", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: 2000, depositEnabled: false });
    assessGuestReliability.mockReturnValue("risky");
    await expect(rebookRequiresDeposit("v1", reservation)).resolves.toBe(true);
    expect(findByEmail).toHaveBeenCalledWith("v1", "ana@example.com");
  });

  it("needs no deposit for a reliable guest when the policy is off", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: 2000, depositEnabled: false });
    assessGuestReliability.mockReturnValue("reliable");
    await expect(rebookRequiresDeposit("v1", reservation)).resolves.toBe(false);
  });

  it("falls back to the phone when the reservation has no email", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: 2000, depositEnabled: false });
    findByPhone.mockResolvedValue({ id: "g2" });
    assessGuestReliability.mockReturnValue("risky");
    const noEmail = { ...reservation, guestEmail: null } as unknown as Reservation;
    await expect(rebookRequiresDeposit("v1", noEmail)).resolves.toBe(true);
    expect(findByPhone).toHaveBeenCalledWith("v1", "+15555550100");
  });

  it("judges the guest the phone belongs to when the email is new (#14728)", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: 2000, depositEnabled: false });
    findByEmail.mockResolvedValue(null);
    findByPhone.mockResolvedValue({ id: "g2" });
    assessGuestReliability.mockReturnValue("risky");
    await expect(rebookRequiresDeposit("v1", reservation)).resolves.toBe(true);
    expect(assessGuestReliability).toHaveBeenCalledWith({ id: "g2" }, null);
  });

  it("judges the email's guest when the email and the phone match different guests", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: 2000, depositEnabled: false });
    findByPhone.mockResolvedValue({ id: "g2" });
    assessGuestReliability.mockReturnValue("reliable");
    await expect(rebookRequiresDeposit("v1", reservation)).resolves.toBe(false);
    expect(assessGuestReliability).toHaveBeenCalledWith({ id: "g1" }, null);
  });

  it("judges a known guest record without looking anyone up by contact (#13902)", async () => {
    getPolicyById.mockResolvedValue({ depositAmountCents: 2000, depositEnabled: false });
    assessGuestReliability.mockReturnValue("risky");
    const record = { id: "g3" } as never;
    const empty = { guestEmail: null, guestPhone: null };
    await expect(rebookRequiresDeposit("v1", empty, record)).resolves.toBe(true);
    expect(assessGuestReliability).toHaveBeenCalledWith(record, null);
    expect(findByEmail).not.toHaveBeenCalled();
    expect(findByPhone).not.toHaveBeenCalled();
  });
});

describe("defaultRebookDeps.findCancelOutcome", () => {
  beforeEach(() => vi.clearAllMocks());

  it("flattens the outcome, taking the guest message from its date exception or availability block", async () => {
    closureOutcomeFindFirst.mockResolvedValue({
      id: "out-1",
      refund: "pending",
      rebookedReservationId: null,
      dateException: { guestMessage: "We're closed that night." },
      availabilityBlock: null,
      reservation: {
        locale: "es-MX",
        experience: { id: "golden" },
        deposit: { stripePaymentIntentId: "pi_1" },
      },
    });

    await expect(defaultRebookDeps.findCancelOutcome("res-1", "v1")).resolves.toEqual({
      id: "out-1",
      refund: "pending",
      rebookedReservationId: null,
      guestMessage: "We're closed that night.",
      locale: "es-MX",
      experience: true,
    });
    expect(closureOutcomeFindFirst).toHaveBeenCalledWith({
      where: { reservationId: "res-1", venueId: "v1", action: "cancel" },
      select: {
        id: true,
        refund: true,
        rebookedReservationId: true,
        dateException: { select: { guestMessage: true } },
        availabilityBlock: { select: { guestMessage: true } },
        reservation: {
          select: {
            locale: true,
            experience: true,
            deposit: { select: { stripePaymentIntentId: true } },
          },
        },
      },
    });
  });

  it.each(["pending", "failed"])(
    "mentions no refund for a card that was only saved (%s, #14351)",
    async (refund) => {
      closureOutcomeFindFirst.mockResolvedValue({
        id: "out-1",
        refund,
        rebookedReservationId: null,
        dateException: null,
        availabilityBlock: null,
        reservation: { deposit: { stripePaymentIntentId: null } },
      });
      const outcome = await defaultRebookDeps.findCancelOutcome("res-1", "v1");
      expect(outcome?.refund).toBe("none");
    }
  );

  it("resolves null when the reservation has no cancel outcome", async () => {
    closureOutcomeFindFirst.mockResolvedValue(null);

    await expect(defaultRebookDeps.findCancelOutcome("res-1", "v1")).resolves.toBeNull();
  });
});

describe("defaultRebookDeps.findRebooked", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads the rebooked reservation's id and start time", async () => {
    reservationFindUnique.mockResolvedValue({
      id: "res-2",
      startTime: new Date("2026-12-05"),
      status: "CONFIRMED",
    });

    await expect(defaultRebookDeps.findRebooked("res-2")).resolves.toEqual({
      id: "res-2",
      startTime: new Date("2026-12-05"),
    });
    expect(reservationFindUnique).toHaveBeenCalledWith({
      where: { id: "res-2" },
      select: { id: true, startTime: true, status: true },
    });
  });

  it("finds none once the new booking was cancelled too (#14857)", async () => {
    reservationFindUnique.mockResolvedValue({
      id: "res-2",
      startTime: new Date("2026-12-05"),
      status: "CANCELLED",
    });

    await expect(defaultRebookDeps.findRebooked("res-2")).resolves.toBeNull();
  });
});

describe("defaultRebookDeps.linkOutcome", () => {
  const txWith = (count: number) => ({
    closureOutcome: { updateMany: vi.fn().mockResolvedValue({ count }) },
  });

  it("links the outcome to the new reservation when it is still unclaimed", async () => {
    const tx = txWith(1);

    await expect(defaultRebookDeps.linkOutcome(tx as never, "out-1", "res-2")).resolves.toBe(true);
    expect(tx.closureOutcome.updateMany).toHaveBeenCalledWith({
      where: { id: "out-1", rebookedReservationId: null },
      data: { rebookedReservationId: "res-2" },
    });
  });

  it("reports false when a concurrent rebook already claimed the outcome", async () => {
    await expect(defaultRebookDeps.linkOutcome(txWith(0) as never, "out-1", "res-2")).resolves.toBe(
      false
    );
  });
});
