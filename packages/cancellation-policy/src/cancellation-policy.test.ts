import { describe, it, expect } from "vitest";
import {
  describeCancellationPolicy,
  evaluateCancellationFee,
  feeAfterRefunds,
  unsentRefundFee,
  keptDepositFee,
  formatCancellationTerms,
} from "./cancellation-policy.js";
import type { CancellationPolicy } from "./cancellation-policy.js";

const BASE_DEPOSIT_CENTS = 10000; // $100.00

describe("evaluateCancellationFee", () => {
  // Policy: 24h free window, 50% late fee, 100% no-show fee
  const policy: CancellationPolicy = {
    depositAmountCents: BASE_DEPOSIT_CENTS,
    freeCancellationHours: 24,
    lateCancellationFeePercent: 50,
    noShowFeePercent: 100,
  };

  const reservationTime = new Date("2026-06-20T19:00:00Z");

  describe("free cancellation (within window)", () => {
    it("returns feeType 'none' and full refund when cancellation is well within the free window", () => {
      // Cancelled 48h before reservation
      const cancellationTime = new Date("2026-06-18T19:00:00Z");
      const result = evaluateCancellationFee(policy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("none");
      expect(result.feeAmountCents).toBe(0);
      expect(result.refundAmountCents).toBe(BASE_DEPOSIT_CENTS);
      expect(result.depositAction).toBe("refund_full");
    });

    it("returns feeType 'none' at exactly the boundary (inclusive — 24h before)", () => {
      // Cancelled exactly 24h before = boundary, should be within free window
      const cancellationTime = new Date("2026-06-19T19:00:00Z");
      const result = evaluateCancellationFee(policy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("none");
      expect(result.feeAmountCents).toBe(0);
      expect(result.refundAmountCents).toBe(BASE_DEPOSIT_CENTS);
      expect(result.depositAction).toBe("refund_full");
    });
  });

  describe("late cancellation (outside window, before reservation)", () => {
    it("returns feeType 'late' and partial fee when cancellation is after the free window", () => {
      // Cancelled 12h before reservation (inside the 24h late window)
      const cancellationTime = new Date("2026-06-20T07:00:00Z");
      const result = evaluateCancellationFee(policy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("late");
      expect(result.feeAmountCents).toBe(5000); // 50% of $100
      expect(result.refundAmountCents).toBe(5000); // other 50% refunded
      expect(result.depositAction).toBe("refund_partial");
    });

    it("rounds fee amount down to nearest cent (integer math)", () => {
      const oddPolicy: CancellationPolicy = {
        depositAmountCents: 999, // $9.99
        freeCancellationHours: 24,
        lateCancellationFeePercent: 33,
        noShowFeePercent: 100,
      };
      const cancellationTime = new Date("2026-06-20T07:00:00Z");
      const result = evaluateCancellationFee(oddPolicy, reservationTime, cancellationTime);

      // 33% of 999 = 329.67 → floor = 329 cents
      expect(result.feeAmountCents).toBe(329);
      expect(result.refundAmountCents).toBe(999 - 329);
    });

    it("defaults to 0% (full refund) when lateCancellationFeePercent is null", () => {
      const nullLateFeePolicy: CancellationPolicy = {
        depositAmountCents: BASE_DEPOSIT_CENTS,
        freeCancellationHours: 24,
        lateCancellationFeePercent: null,
        noShowFeePercent: 100,
      };
      const cancellationTime = new Date("2026-06-20T07:00:00Z"); // inside the late window

      const result = evaluateCancellationFee(nullLateFeePolicy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("late");
      expect(result.feeAmountCents).toBe(0);
      expect(result.refundAmountCents).toBe(BASE_DEPOSIT_CENTS);
      expect(result.depositAction).toBe("refund_partial");
    });
  });

  describe("no-show (cancellation at or after reservation time)", () => {
    it("returns feeType 'noshow' when cancellation is at the reservation time", () => {
      const cancellationTime = new Date("2026-06-20T19:00:00Z");
      const result = evaluateCancellationFee(policy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("noshow");
      expect(result.feeAmountCents).toBe(BASE_DEPOSIT_CENTS); // 100%
      expect(result.refundAmountCents).toBe(0);
      expect(result.depositAction).toBe("forfeit");
    });

    it("returns feeType 'noshow' when cancellation is after the reservation time", () => {
      const cancellationTime = new Date("2026-06-20T21:00:00Z");
      const result = evaluateCancellationFee(policy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("noshow");
      expect(result.feeAmountCents).toBe(BASE_DEPOSIT_CENTS);
      expect(result.refundAmountCents).toBe(0);
      expect(result.depositAction).toBe("forfeit");
    });

    it("partially refunds (not full forfeit) when noShowFeePercent < 100", () => {
      const partialNoShowPolicy: CancellationPolicy = {
        depositAmountCents: BASE_DEPOSIT_CENTS,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 50, // only 50% no-show fee — guest gets the rest back
      };
      const cancellationTime = new Date("2026-06-20T19:00:00Z"); // at reservation time

      const result = evaluateCancellationFee(
        partialNoShowPolicy,
        reservationTime,
        cancellationTime
      );

      expect(result.feeType).toBe("noshow");
      expect(result.feeAmountCents).toBe(5000); // 50% of $100
      expect(result.refundAmountCents).toBe(5000); // other 50% refunded
      // Must NOT be a full forfeit — a partial refund is owed to the guest.
      expect(result.depositAction).toBe("refund_partial");
    });

    it("still forfeits the full deposit when noShowFeePercent is 100", () => {
      const cancellationTime = new Date("2026-06-20T19:00:00Z");
      const result = evaluateCancellationFee(policy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("noshow");
      expect(result.refundAmountCents).toBe(0);
      expect(result.depositAction).toBe("forfeit");
    });

    it("defaults to a full 100% forfeit when noShowFeePercent is null", () => {
      const nullNoShowFeePolicy: CancellationPolicy = {
        depositAmountCents: BASE_DEPOSIT_CENTS,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: null,
      };
      const cancellationTime = new Date("2026-06-20T19:00:00Z"); // at reservation time

      const result = evaluateCancellationFee(
        nullNoShowFeePolicy,
        reservationTime,
        cancellationTime
      );

      expect(result.feeType).toBe("noshow");
      expect(result.feeAmountCents).toBe(BASE_DEPOSIT_CENTS);
      expect(result.refundAmountCents).toBe(0);
      expect(result.depositAction).toBe("forfeit");
    });
  });

  describe("no policy configured", () => {
    it("returns full refund with feeType 'none' when policy is null", () => {
      const cancellationTime = new Date("2026-06-20T07:00:00Z");
      const result = evaluateCancellationFee(null, reservationTime, cancellationTime);

      expect(result.feeType).toBe("none");
      expect(result.feeAmountCents).toBe(0);
      expect(result.refundAmountCents).toBe(0);
      expect(result.depositAction).toBe("refund_full");
    });

    it("returns full refund when policy has no freeCancellationHours (no policy configured)", () => {
      const noWindowPolicy: CancellationPolicy = {
        depositAmountCents: BASE_DEPOSIT_CENTS,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      };
      const cancellationTime = new Date("2026-06-20T18:30:00Z"); // 30 min before
      const result = evaluateCancellationFee(noWindowPolicy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("none");
      expect(result.feeAmountCents).toBe(0);
      expect(result.refundAmountCents).toBe(BASE_DEPOSIT_CENTS);
      expect(result.depositAction).toBe("refund_full");
    });
  });

  describe("100% late cancellation fee", () => {
    it("deposits full forfeit when lateCancellationFeePercent is 100", () => {
      const fullFeePolicy: CancellationPolicy = {
        depositAmountCents: BASE_DEPOSIT_CENTS,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 100,
        noShowFeePercent: 100,
      };
      const cancellationTime = new Date("2026-06-20T07:00:00Z");
      const result = evaluateCancellationFee(fullFeePolicy, reservationTime, cancellationTime);

      expect(result.feeType).toBe("late");
      expect(result.feeAmountCents).toBe(BASE_DEPOSIT_CENTS);
      expect(result.refundAmountCents).toBe(0);
      expect(result.depositAction).toBe("refund_partial");
    });
  });

  describe("zero deposit amount", () => {
    it("returns zero fees when deposit amount is zero", () => {
      const zeroPolicyFee: CancellationPolicy = {
        depositAmountCents: 0,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      };
      const cancellationTime = new Date("2026-06-20T07:00:00Z");
      const result = evaluateCancellationFee(zeroPolicyFee, reservationTime, cancellationTime);

      expect(result.feeAmountCents).toBe(0);
      expect(result.refundAmountCents).toBe(0);
    });
  });
});

describe("formatCancellationTerms", () => {
  it("returns plain-language summary for standard policy", () => {
    const policy: CancellationPolicy = {
      depositAmountCents: 10000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    };
    const result = formatCancellationTerms(policy, "usd");

    expect(result).toContain("24");
    expect(result).toContain("50%");
  });

  it("reads a currency with no minor unit as whole units", () => {
    const policy: CancellationPolicy = {
      depositAmountCents: 10000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    };

    expect(formatCancellationTerms(policy, "jpy")).toContain("(¥5,000)");
    expect(formatCancellationTerms(policy, "usd")).toContain("($50.00)");
  });

  it("returns 'No cancellation fees' when no policy is configured", () => {
    const result = formatCancellationTerms(null, "usd");
    expect(result).toContain("No cancellation fees");
  });

  it("returns 'No cancellation fees' when freeCancellationHours is null", () => {
    const policy: CancellationPolicy = {
      depositAmountCents: 10000,
      freeCancellationHours: null,
      lateCancellationFeePercent: null,
      noShowFeePercent: null,
    };
    const result = formatCancellationTerms(policy, "usd");
    expect(result).toContain("No cancellation fees");
  });

  it("discloses the no-show fee percent and dollar amount when noShowFeePercent is set", () => {
    const policy: CancellationPolicy = {
      depositAmountCents: 10000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 75,
    };
    const result = formatCancellationTerms(policy, "usd");
    expect(result).toContain("no-show");
    expect(result).toContain("75%");
    // 75% of $100.00 = $75.00
    expect(result).toContain("$75.00");
  });

  it("defaults the no-show disclosure to 100% forfeit when noShowFeePercent is null", () => {
    const policy: CancellationPolicy = {
      depositAmountCents: 10000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: null,
    };
    const result = formatCancellationTerms(policy, "usd");
    expect(result).toContain("no-show");
    expect(result).toContain("100%");
    expect(result).toContain("$100.00");
  });
});

describe("describeCancellationPolicy", () => {
  it("describes a missing policy as no-fees", () => {
    expect(describeCancellationPolicy(null)).toEqual({ kind: "no-fees" });
  });

  it("describes a policy without a free window as no-fees", () => {
    expect(
      describeCancellationPolicy({
        depositAmountCents: 10000,
        freeCancellationHours: null,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      })
    ).toEqual({ kind: "no-fees" });
  });

  it("describes a full policy with fee percents and integer-cent amounts", () => {
    expect(
      describeCancellationPolicy({
        depositAmountCents: 10000,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      })
    ).toEqual({
      kind: "free-window",
      freeHours: 24,
      lateFeePercent: 50,
      lateFeeAmountCents: 5000,
      noShowFeePercent: 100,
      noShowFeeAmountCents: 10000,
    });
  });

  it("defaults a null late fee to 0% and a null no-show fee to 100%", () => {
    expect(
      describeCancellationPolicy({
        depositAmountCents: 999,
        freeCancellationHours: 2,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      })
    ).toEqual({
      kind: "free-window",
      freeHours: 2,
      lateFeePercent: 0,
      lateFeeAmountCents: 0,
      noShowFeePercent: 100,
      noShowFeeAmountCents: 999,
    });
  });

  it("floors fractional cents", () => {
    const d = describeCancellationPolicy({
      depositAmountCents: 1001,
      freeCancellationHours: 1,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });
    expect(d).toMatchObject({ lateFeeAmountCents: 500 });
  });
});

describe("feeAfterRefunds", () => {
  const late = {
    feeType: "late",
    feeAmountCents: 2500,
    refundAmountCents: 2500,
    depositAction: "refund_partial",
  } as const;
  const free = {
    feeType: "none",
    feeAmountCents: 0,
    refundAmountCents: 5000,
    depositAction: "refund_full",
  } as const;

  // Earlier refunds count towards the refund, so the venue keeps at most what is left (#15371).
  it.each([
    ["nothing refunded", late, 0, late],
    ["fee below what is left", late, 1000, { ...late, refundAmountCents: 1500 }],
    [
      "fee above what is left",
      late,
      4000,
      { ...late, feeAmountCents: 1000, refundAmountCents: 0, depositAction: "forfeit" },
    ],
    ["free", free, 4000, { ...free, refundAmountCents: 1000, depositAction: "refund_partial" }],
    ["all refunded", late, 5000, { ...free, refundAmountCents: 0 }],
  ])("%s", (_name, fee, refunded, expected) => {
    expect(feeAfterRefunds(fee, 5000, refunded)).toEqual(expected);
  });
});

describe("unsentRefundFee", () => {
  const halfDone = { status: "partial_refunded", amountCents: 5000, refundAmountCents: 2000 };

  it("quotes the saved late fee and the refund still to send (#15387)", () => {
    expect(unsentRefundFee(halfDone)).toEqual({
      feeType: "late",
      feeAmountCents: 3000,
      refundAmountCents: 2000,
      depositAction: "refund_partial",
    });
  });

  it.each([
    ["held", { status: "held" }],
    ["paid as an upgrade fee", { upgradeFeeChargedCents: 1000 }],
    ["missing its refund amount", { refundAmountCents: null }],
  ])("has nothing to send for a deposit %s", (_name, change) => {
    expect(unsentRefundFee({ ...halfDone, ...change })).toBeNull();
  });
});

describe("keptDepositFee", () => {
  it("quotes what is kept of a forfeited deposit, less any refund already made (#15399)", () => {
    expect(keptDepositFee({ status: "forfeited", amountCents: 5000 })).toEqual({
      feeType: "late",
      feeAmountCents: 5000,
      refundAmountCents: 0,
      depositAction: "forfeit",
    });
    expect(
      keptDepositFee({ status: "forfeited", amountCents: 5000, postCaptureRefundCents: 1000 })
    ).toMatchObject({ feeAmountCents: 4000, refundAmountCents: 0 });
  });

  it.each(["held", "applied", "pending", "refunded", "partial_refunded", "uncollectable"])(
    "has nothing kept for a %s deposit",
    (status) => {
      expect(keptDepositFee({ status, amountCents: 5000 })).toBeNull();
    }
  );
});
