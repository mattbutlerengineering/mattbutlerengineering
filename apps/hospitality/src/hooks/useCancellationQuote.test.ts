import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { CancellationPolicy } from "@mbe/cancellation-policy";
import {
  evaluateCancellationQuote,
  withQuotedFeeNote,
  useCancellationQuote,
  type CancellationQuote,
} from "./useCancellationQuote.js";
import { useVenuePolicy } from "./useVenuePolicy.js";
import { localeRuntime } from "../i18n/runtime.js";
import frCA from "../i18n/catalogs/fr-CA.json";

// The quote owns fee evaluation + label formatting; it is tested here as a pure
// function WITHOUT rendering the cancel dialog. The hook wrapper is exercised
// separately with a stubbed `useVenuePolicy`.
vi.mock("./useVenuePolicy.js", () => ({ useVenuePolicy: vi.fn() }));
const viewer = vi.hoisted(() => ({
  user: { email: "ana@example.com", emailVerified: true as boolean | undefined },
  isAdmin: false,
}));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: viewer.user }) }));
vi.mock("./useIsAdmin.js", () => ({ useIsAdmin: () => viewer.isAdmin }));

const basePolicy: CancellationPolicy = {
  depositAmountCents: 5000, // $50.00
  freeCancellationHours: 2,
  lateCancellationFeePercent: 50,
  noShowFeePercent: 100,
};

// Fixed clock so timing branches are deterministic.
const NOW = new Date("2026-06-20T18:00:00Z");
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 60 * 60 * 1000);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 60 * 60 * 1000);

describe("evaluateCancellationQuote", () => {
  it("returns null when there is no policy (dialog shows no fee section)", () => {
    expect(evaluateCancellationQuote(null, hoursFromNow(4), "usd", NOW)).toBeNull();
  });

  it("yields a free-cancellation fee and label inside the free window", () => {
    // 4h before reservation, 2h free window → free.
    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(4), "usd", NOW);
    expect(quote).not.toBeNull();
    expect(quote?.fee.feeType).toBe("none");
    expect(quote?.fee.feeAmountCents).toBe(0);
    expect(quote?.label).toMatch(/no cancellation fee/i);
    expect(quote?.label).toContain("$50.00");
  });

  it("refunds only what is left when a free cancellation follows a partial refund (#15371)", () => {
    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(4), "usd", NOW, "guest", 4000);
    expect(quote?.fee).toMatchObject({ feeAmountCents: 0, refundAmountCents: 1000 });
    expect(quote?.label).toBe("No cancellation fee — refund of the remaining $10.00");
  });

  it("yields a late-cancellation fee and label after the free window", () => {
    // 1h before reservation, 2h free window → late; 50% of $50 = $25.
    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(1), "usd", NOW);
    expect(quote?.fee.feeType).toBe("late");
    expect(quote?.fee.feeAmountCents).toBe(2500);
    expect(quote?.label).toMatch(/late cancellation fee/i);
    expect(quote?.label).toContain("$25.00");
  });

  it("yields a no-show fee and label at/after reservation time", () => {
    // 1h after reservation → no-show; 100% of $50 = $50 forfeited.
    const quote = evaluateCancellationQuote(basePolicy, hoursAgo(1), "usd", NOW);
    expect(quote?.fee.feeType).toBe("noshow");
    expect(quote?.fee.feeAmountCents).toBe(5000);
    expect(quote?.label).toMatch(/no-show fee/i);
    expect(quote?.label).toMatch(/\$50\.00 forfeited/i);
  });

  it("formats the label with the supplied currency", () => {
    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(4), "gbp", NOW);
    expect(quote?.label).toContain("£50.00");
  });

  it("defaults to usd when no currency is supplied", () => {
    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(4), undefined, NOW);
    expect(quote?.label).toContain("$50.00");
  });
});

describe("evaluateCancellationQuote — staff initiator (#6335)", () => {
  it("waives the late fee and refunds in full, matching the server's staff branch", () => {
    // 1h before, 2h free window → a guest would pay 50%; staff cancel is fee-waived.
    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(1), "usd", NOW, "staff");
    expect(quote?.fee.feeType).toBe("none");
    expect(quote?.fee.feeAmountCents).toBe(0);
    expect(quote?.fee.refundAmountCents).toBe(5000);
    expect(quote?.fee.depositAction).toBe("refund_full");
    expect(quote?.label).toMatch(/no cancellation fee/i);
    expect(withQuotedFeeNote("note", quote)).toBe("note");
  });

  it("waives the no-show fee for staff too", () => {
    const quote = evaluateCancellationQuote(basePolicy, hoursAgo(1), "usd", NOW, "staff");
    expect(quote?.fee.feeType).toBe("none");
  });

  it("still returns null without a policy", () => {
    expect(evaluateCancellationQuote(null, hoursFromNow(1), "usd", NOW, "staff")).toBeNull();
  });

  it("keeps guest quoting unchanged by default", () => {
    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(1), "usd", NOW);
    expect(quote?.fee.feeType).toBe("late");
  });
});

describe("withQuotedFeeNote", () => {
  const feeQuote: CancellationQuote = {
    fee: {
      feeType: "noshow",
      feeAmountCents: 5000,
      refundAmountCents: 0,
      depositAction: "forfeit",
    },
    label: "No-show fee: $50.00 forfeited — refund $0.00",
    currency: "usd",
  };
  const freeQuote: CancellationQuote = {
    fee: {
      feeType: "none",
      feeAmountCents: 0,
      refundAmountCents: 5000,
      depositAction: "refund_full",
    },
    label: "No cancellation fee — full refund of $50.00",
    currency: "usd",
  };

  it("returns the note unchanged when there is no quote", () => {
    expect(withQuotedFeeNote("staff note", null)).toBe("staff note");
  });

  it("returns the note unchanged for a free cancellation (no fee to record)", () => {
    expect(withQuotedFeeNote("staff note", freeQuote)).toBe("staff note");
  });

  it("appends the quoted fee label when a fee applies", () => {
    const result = withQuotedFeeNote("staff note", feeQuote);
    expect(result).toContain("staff note");
    expect(result).toContain(feeQuote.label);
  });

  it("uses the quoted fee label as the whole note when the staff note is empty", () => {
    expect(withQuotedFeeNote("", feeQuote)).toContain(feeQuote.label);
  });
});

describe("persisted cancellation note in a non-English dashboard", () => {
  afterEach(async () => {
    await localeRuntime.i18n.changeLanguage("en-US");
  });

  it("shows the fee in the staff locale but saves the audit note in en-US", async () => {
    localeRuntime.i18n.addResourceBundle("fr-CA", "translation", frCA, true, true);
    await localeRuntime.i18n.changeLanguage("fr-CA");

    const quote = evaluateCancellationQuote(basePolicy, hoursFromNow(1), "usd", NOW);

    // On screen: French.
    expect(quote?.label).not.toMatch(/late cancellation fee/i);
    // Saved record: canonical English, independent of who cancelled.
    expect(withQuotedFeeNote("", quote)).toBe(
      "Quoted at cancellation: Late cancellation fee: $25.00 — refund $25.00"
    );
  });
});

describe("useCancellationQuote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns a quote derived from the venue policy for the given reservation time", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: basePolicy,
      currencyCode: null,
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const { result } = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 4 * 60 * 60 * 1000),
        currency: "usd",
      })
    );
    expect(result.current.quote).not.toBeNull();
    expect(result.current.quote?.fee.feeType).toBe("none");
    expect(result.current.isLoading).toBe(false);
  });

  it("quotes staff no fee inside the late window: the server waives it for them (#15000)", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: basePolicy,
      currencyCode: null,
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const { result } = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
      })
    );
    expect(result.current.quote?.fee.feeType).toBe("none");
    expect(withQuotedFeeNote("n", result.current.quote)).toBe("n");
  });

  it("quotes staff the refund of what is left after a partial refund (#15376)", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: basePolicy,
      currencyCode: null,
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const { result } = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
        depositAmountCents: 5000,
        alreadyRefundedCents: 4000,
      })
    );
    expect(result.current.quote?.fee.refundAmountCents).toBe(1000);
  });

  it.each([
    ["their own booking", "ana@example.com", true, false, "late"],
    ["another guest's booking", "bo@example.com", true, false, "none"],
    ["their own booking as an admin", "ana@example.com", true, true, "none"],
    ["a booking under their unverified email", "ana@example.com", undefined, false, "none"],
  ])(
    "quotes staff cancelling %s as the server charges it (#15000)",
    (_case, guestEmail, emailVerified, isAdmin, feeType) => {
      viewer.user.emailVerified = emailVerified;
      viewer.isAdmin = isAdmin;
      vi.mocked(useVenuePolicy).mockReturnValue({
        policy: basePolicy,
        currencyCode: null,
        isLoading: false,
        isUnknown: false,
        refetch: vi.fn(),
      });
      const { result } = renderHook(() =>
        useCancellationQuote({
          slug: "the-oak-table",
          reservationTime: new Date(Date.now() + 60 * 60 * 1000),
          guestEmail,
        })
      );
      viewer.user.emailVerified = true;
      viewer.isAdmin = false;
      expect(result.current.quote?.fee.feeType).toBe(feeType);
    }
  );

  it("returns a null quote when no reservation time is supplied", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: basePolicy,
      currencyCode: null,
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const { result } = renderHook(() =>
      useCancellationQuote({ slug: "the-oak-table", reservationTime: undefined })
    );
    expect(result.current.quote).toBeNull();
  });

  it("returns a null quote when the venue has no policy", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: null,
      currencyCode: null,
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const { result } = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 4 * 60 * 60 * 1000),
      })
    );
    expect(result.current.quote).toBeNull();
  });

  it("multiplies per_person depositAmountCents by partySize when no actual deposit is supplied", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: { ...basePolicy, depositAmountCents: 2500, lateCancellationFeePercent: 50 },
      depositType: "per_person",
      currencyCode: "USD",
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const { result } = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
        partySize: 4,
        currency: "usd",
      })
    );
    expect(result.current.quote?.fee.refundAmountCents).toBe(10000);
  });

  it("prefers actual depositAmountCents over venue config calculation", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: { ...basePolicy, depositAmountCents: 2500, lateCancellationFeePercent: 50 },
      depositType: "per_person",
      currencyCode: "USD",
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const { result } = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
        partySize: 4,
        depositAmountCents: 12000,
        currency: "usd",
      })
    );
    expect(result.current.quote?.fee.refundAmountCents).toBe(12000);
  });

  it("does not multiply flat deposits by partySize and handles missing partySize or 0 deposit override", () => {
    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: { ...basePolicy, depositAmountCents: 5000, lateCancellationFeePercent: 50 },
      depositType: "flat",
      currencyCode: "USD",
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const flat = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
        partySize: 4,
      })
    );
    expect(flat.result.current.quote?.fee.refundAmountCents).toBe(5000);

    vi.mocked(useVenuePolicy).mockReturnValue({
      policy: { ...basePolicy, depositAmountCents: 2500, lateCancellationFeePercent: 50 },
      depositType: "per_person",
      currencyCode: "USD",
      isLoading: false,
      isUnknown: false,
      refetch: vi.fn(),
    });
    const noParty = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
      })
    );
    expect(noParty.result.current.quote).toBeNull();

    const zeroParty = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
        partySize: 0,
      })
    );
    expect(zeroParty.result.current.quote).toBeNull();

    const zeroDeposit = renderHook(() =>
      useCancellationQuote({
        slug: "the-oak-table",
        reservationTime: new Date(Date.now() + 60 * 60 * 1000),
        partySize: 4,
        depositAmountCents: 0,
      })
    );
    expect(zeroDeposit.result.current.quote?.fee.feeAmountCents).toBe(0);
    expect(zeroDeposit.result.current.quote?.fee.refundAmountCents).toBe(0);
  });
});
