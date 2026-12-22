import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SEARCH_DEDUPE_WINDOW_MS,
  compareServicePeriods,
  observeTimeUpgradeOpportunities,
  type AvailabilityDecision,
  type LiveOpeningInput,
  type ObservationSearchInput,
  type ReadOnlyAvailabilityPort,
} from "./time-upgrade-observation.js";

const MINUTE = 60_000;
const BASE_MS = Date.parse("2026-12-18T17:00:00.000Z");

const allowAllAvailability: ReadOnlyAvailabilityPort = {
  evaluate: () => ({ eligible: true }),
};

function makeSearch(overrides: Partial<ObservationSearchInput> = {}): ObservationSearchInput {
  return {
    venueId: "venue-1",
    serviceDate: "2026-12-18",
    servicePeriod: "dinner",
    partySize: 2,
    preferredMinMinute: 19 * 60,
    preferredMaxMinute: 20 * 60,
    observedAtMs: BASE_MS,
    clientKey: "hmac-client-a",
    tieBreakKey: "req-a",
    ...overrides,
  };
}

function makeOpening(overrides: Partial<LiveOpeningInput> = {}): LiveOpeningInput {
  return {
    openingKey: "opening-1",
    venueId: "venue-1",
    serviceDate: "2026-12-18",
    servicePeriod: "dinner",
    startMinute: 19 * 60 + 30,
    minPartySize: 1,
    maxPartySize: 4,
    releasedAtMs: BASE_MS + 5 * MINUTE,
    lifecycle: "unfilled",
    ...overrides,
  };
}

describe("observeTimeUpgradeOpportunities", () => {
  describe("repeated searches (deduplication)", () => {
    it("deduplicates repeated searches from the same client inside the dedupe window", () => {
      const searches = [
        makeSearch({ observedAtMs: BASE_MS, tieBreakKey: "req-1" }),
        makeSearch({ observedAtMs: BASE_MS + 5 * MINUTE, tieBreakKey: "req-2" }),
        makeSearch({
          observedAtMs: BASE_MS + DEFAULT_SEARCH_DEDUPE_WINDOW_MS - 1,
          tieBreakKey: "req-3",
        }),
      ];
      const openings = [makeOpening({ releasedAtMs: BASE_MS + 10 * MINUTE })];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.dedupeWindowMs).toBe(DEFAULT_SEARCH_DEDUPE_WINDOW_MS);
      expect(report.totals.searches).toEqual({
        raw: 3,
        duplicatesDropped: 2,
        uniquePreferences: 1,
      });
      expect(report.totals.opportunities.singleMoveOnUnfilled).toBe(1);
    });

    it("counts a repeat search after the dedupe window expires as a new preference", () => {
      const searches = [
        makeSearch({ observedAtMs: BASE_MS, tieBreakKey: "req-1" }),
        makeSearch({
          observedAtMs: BASE_MS + DEFAULT_SEARCH_DEDUPE_WINDOW_MS,
          tieBreakKey: "req-2",
        }),
      ];
      const openings = [
        makeOpening({
          openingKey: "opening-1",
          releasedAtMs: BASE_MS + 5 * MINUTE,
        }),
        makeOpening({
          openingKey: "opening-2",
          releasedAtMs: BASE_MS + DEFAULT_SEARCH_DEDUPE_WINDOW_MS + 5 * MINUTE,
        }),
      ];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.totals.searches).toEqual({
        raw: 2,
        duplicatesDropped: 0,
        uniquePreferences: 2,
      });
      expect(report.totals.opportunities.singleMoveOnUnfilled).toBe(2);
    });

    it("keeps distinct client keys separate within the same window", () => {
      const searches = [
        makeSearch({ clientKey: "hmac-a", tieBreakKey: "req-a" }),
        makeSearch({ clientKey: "hmac-b", tieBreakKey: "req-b" }),
      ];

      const report = observeTimeUpgradeOpportunities(
        { searches, openings: [] },
        allowAllAvailability
      );

      expect(report.totals.searches).toEqual({
        raw: 2,
        duplicatesDropped: 0,
        uniquePreferences: 2,
      });
    });
  });

  describe("direct fills, unfilled released slots, and original slots", () => {
    it("separates a direct fill so it is never miscounted as an incremental single-move opportunity", () => {
      const searches = [makeSearch({ observedAtMs: BASE_MS })];
      const openings = [
        makeOpening({
          openingKey: "opening-direct",
          lifecycle: "direct_fill",
          releasedAtMs: BASE_MS + 2 * MINUTE,
          filledAtMs: BASE_MS + 6 * MINUTE,
        }),
      ];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.totals.openings).toEqual({
        total: 1,
        directFills: 1,
        unfilled: 0,
        subsequentlyFilledOriginalSlots: 0,
        unfilledWithoutMatch: 0,
      });
      expect(report.totals.opportunities).toEqual({
        singleMoveOnUnfilled: 0,
        wouldCompeteWithDirectFill: 1,
        unmatched: 0,
      });
    });

    it("counts an unfilled released slot with an eligible preference as a single-move opportunity", () => {
      const searches = [makeSearch({ observedAtMs: BASE_MS })];
      const openings = [
        makeOpening({
          openingKey: "opening-unfilled",
          lifecycle: "unfilled",
          releasedAtMs: BASE_MS + 2 * MINUTE,
        }),
      ];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.totals.openings).toEqual({
        total: 1,
        directFills: 0,
        unfilled: 1,
        subsequentlyFilledOriginalSlots: 0,
        unfilledWithoutMatch: 0,
      });
      expect(report.totals.opportunities).toEqual({
        singleMoveOnUnfilled: 1,
        wouldCompeteWithDirectFill: 0,
        unmatched: 0,
      });
    });

    it("tracks an unfilled released slot with no matching preference separately", () => {
      const searches = [
        makeSearch({
          preferredMinMinute: 17 * 60,
          preferredMaxMinute: 18 * 60,
        }),
      ];
      const openings = [
        makeOpening({
          openingKey: "opening-late",
          startMinute: 21 * 60,
          lifecycle: "unfilled",
        }),
      ];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.totals.openings.unfilledWithoutMatch).toBe(1);
      expect(report.totals.opportunities.singleMoveOnUnfilled).toBe(0);
      expect(report.totals.opportunities.unmatched).toBe(1);
      expect(report.totals.unmatchedReasons.outside_preference_window).toBe(1);
    });

    it("separates subsequently filled original slots without double-counting them as direct fills or single moves", () => {
      const searches = [makeSearch({ observedAtMs: BASE_MS })];
      const openings = [
        makeOpening({
          openingKey: "opening-direct",
          lifecycle: "direct_fill",
          releasedAtMs: BASE_MS + 1 * MINUTE,
        }),
        makeOpening({
          openingKey: "opening-unfilled",
          lifecycle: "unfilled",
          releasedAtMs: BASE_MS + 2 * MINUTE,
        }),
        makeOpening({
          openingKey: "opening-original-backfill",
          lifecycle: "filled_as_original_slot",
          releasedAtMs: BASE_MS + 3 * MINUTE,
          filledAtMs: BASE_MS + 8 * MINUTE,
        }),
      ];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.totals.openings).toEqual({
        total: 3,
        directFills: 1,
        unfilled: 1,
        subsequentlyFilledOriginalSlots: 1,
        unfilledWithoutMatch: 1,
      });
      // The single preference matches at most one opening (the earliest eligible opening)
      // and the vacated original slot is never treated as a fresh move target.
      expect(report.totals.opportunities).toEqual({
        singleMoveOnUnfilled: 0,
        wouldCompeteWithDirectFill: 1,
        unmatched: 0,
      });
      expect(report.totals.openings.total).toBe(
        report.totals.openings.directFills +
          report.totals.openings.unfilled +
          report.totals.openings.subsequentlyFilledOriginalSlots
      );
    });
  });

  describe("competing requests (deterministic tie-breaking)", () => {
    it("breaks ties by earliest observedAtMs regardless of input order", () => {
      const early = makeSearch({
        clientKey: "hmac-early",
        tieBreakKey: "req-z",
        observedAtMs: BASE_MS,
      });
      const late = makeSearch({
        clientKey: "hmac-late",
        tieBreakKey: "req-a",
        observedAtMs: BASE_MS + 1 * MINUTE,
      });
      const opening = makeOpening({
        openingKey: "opening-single",
        releasedAtMs: BASE_MS + 5 * MINUTE,
        lifecycle: "unfilled",
      });

      const forward = observeTimeUpgradeOpportunities(
        { searches: [early, late], openings: [opening] },
        allowAllAvailability
      );
      const reversed = observeTimeUpgradeOpportunities(
        { searches: [late, early], openings: [opening] },
        allowAllAvailability
      );

      expect(reversed).toEqual(forward);
      expect(forward.totals.opportunities).toEqual({
        singleMoveOnUnfilled: 1,
        wouldCompeteWithDirectFill: 0,
        unmatched: 1,
      });
      expect(forward.totals.competingRequests).toEqual({
        contendedOpenings: 1,
        lostTieBreaks: 1,
      });
      expect(forward.totals.unmatchedReasons.lost_tie_break).toBe(1);
    });

    it("breaks same-timestamp ties by closest preference midpoint, then party-size fit, then tieBreakKey", () => {
      const primaryOpening = makeOpening({
        openingKey: "opening-1930",
        startMinute: 19 * 60 + 30,
        minPartySize: 1,
        maxPartySize: 4,
        releasedAtMs: BASE_MS + 5 * MINUTE,
      });
      // Second opening at 20:15 only fits fartherMidpoint (19:00–20:30), NOT closerMidpoint (19:15–19:45).
      // So both match (singleMoveOnUnfilled: 2) ONLY if closerMidpoint wins the tie-break at 19:30.
      const fallbackOnlyForFar = makeOpening({
        openingKey: "opening-2015",
        startMinute: 20 * 60 + 15,
        minPartySize: 1,
        maxPartySize: 4,
        releasedAtMs: BASE_MS + 6 * MINUTE,
      });
      const closerMidpoint = makeSearch({
        clientKey: "hmac-mid",
        tieBreakKey: "req-z",
        preferredMinMinute: 19 * 60 + 15,
        preferredMaxMinute: 19 * 60 + 45, // midpoint 19:30 -> distance 0
        partySize: 2,
      });
      const fartherMidpoint = makeSearch({
        clientKey: "hmac-far",
        tieBreakKey: "req-a",
        preferredMinMinute: 19 * 60,
        preferredMaxMinute: 20 * 60 + 30, // midpoint 19:45 -> distance 15
        partySize: 4,
      });

      const reportA = observeTimeUpgradeOpportunities(
        {
          searches: [fartherMidpoint, closerMidpoint],
          openings: [primaryOpening, fallbackOnlyForFar],
        },
        allowAllAvailability
      );
      const reportB = observeTimeUpgradeOpportunities(
        {
          searches: [closerMidpoint, fartherMidpoint],
          openings: [fallbackOnlyForFar, primaryOpening],
        },
        allowAllAvailability
      );
      expect(reportA).toEqual(reportB);
      expect(reportA.totals.opportunities).toEqual({
        singleMoveOnUnfilled: 2,
        wouldCompeteWithDirectFill: 0,
        unmatched: 0,
      });
      expect(reportA.totals.competingRequests).toEqual({
        contendedOpenings: 1,
        lostTieBreaks: 1,
      });

      // Same timestamp, same midpoint: partySize 4 fits maxPartySize 4 better than partySize 2.
      // Second opening only fits partySize 2 (maxPartySize: 2), so both match ONLY if partySize 4 wins 19:30.
      const fallbackOnlyForP2 = makeOpening({
        openingKey: "opening-2top",
        startMinute: 19 * 60 + 30,
        minPartySize: 1,
        maxPartySize: 2,
        releasedAtMs: BASE_MS + 6 * MINUTE,
      });
      const tighterParty = makeSearch({
        clientKey: "hmac-p4",
        tieBreakKey: "req-z",
        partySize: 4,
      });
      const looserParty = makeSearch({
        clientKey: "hmac-p2",
        tieBreakKey: "req-a",
        partySize: 2,
      });
      const evaluate = vi.fn<ReadOnlyAvailabilityPort["evaluate"]>((pref, opening) =>
        pref.partySize >= opening.minPartySize && pref.partySize <= opening.maxPartySize
          ? { eligible: true }
          : { eligible: false, reason: "party_size_mismatch" }
      );
      const reportParty = observeTimeUpgradeOpportunities(
        { searches: [looserParty, tighterParty], openings: [primaryOpening, fallbackOnlyForP2] },
        { evaluate }
      );
      expect(reportParty.totals.opportunities).toEqual({
        singleMoveOnUnfilled: 2,
        wouldCompeteWithDirectFill: 0,
        unmatched: 0,
      });
      expect(reportParty.totals.competingRequests).toEqual({
        contendedOpenings: 1,
        lostTieBreaks: 1,
      });
    });

    it("records availability rejection reasons from the injected rule evaluator", () => {
      const searches = [
        makeSearch({ clientKey: "hmac-1", partySize: 2 }),
        makeSearch({ clientKey: "hmac-2", partySize: 6 }),
      ];
      const openings = [makeOpening({ minPartySize: 1, maxPartySize: 4 })];
      const port: ReadOnlyAvailabilityPort = {
        evaluate: (pref, opening): AvailabilityDecision => {
          if (pref.partySize < opening.minPartySize || pref.partySize > opening.maxPartySize) {
            return { eligible: false, reason: "party_size_mismatch" };
          }
          return { eligible: false, reason: "pacing" };
        },
      };

      const report = observeTimeUpgradeOpportunities({ searches, openings }, port);

      expect(report.totals.opportunities.singleMoveOnUnfilled).toBe(0);
      expect(report.totals.opportunities.unmatched).toBe(2);
      expect(report.totals.openings.unfilledWithoutMatch).toBe(1);
      expect(report.totals.unmatchedReasons.party_size_mismatch).toBe(1);
      expect(report.totals.unmatchedReasons.pacing).toBe(1);
    });

    it("records no_opening_in_period when a service period has zero live openings", () => {
      const report = observeTimeUpgradeOpportunities(
        { searches: [makeSearch()], openings: [] },
        allowAllAvailability
      );

      expect(report.totals.opportunities.unmatched).toBe(1);
      expect(report.totals.unmatchedReasons.no_opening_in_period).toBe(1);
    });

    it("allows a preference that loses a tie-break on one opening to match a second eligible opening", () => {
      const searches = [
        makeSearch({ clientKey: "hmac-1", observedAtMs: BASE_MS, tieBreakKey: "req-1" }),
        makeSearch({
          clientKey: "hmac-2",
          observedAtMs: BASE_MS + 1 * MINUTE,
          tieBreakKey: "req-2",
        }),
      ];
      const openings = [
        makeOpening({ openingKey: "opening-1", releasedAtMs: BASE_MS + 5 * MINUTE }),
        makeOpening({ openingKey: "opening-2", releasedAtMs: BASE_MS + 6 * MINUTE }),
      ];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.totals.opportunities).toEqual({
        singleMoveOnUnfilled: 2,
        wouldCompeteWithDirectFill: 0,
        unmatched: 0,
      });
      expect(report.totals.competingRequests).toEqual({
        contendedOpenings: 1,
        lostTieBreaks: 1,
      });
    });

    it("groups results deterministically by venueId, serviceDate, and servicePeriod", () => {
      const searches = [
        makeSearch({ serviceDate: "2026-12-19", servicePeriod: "dinner", clientKey: "hmac-b" }),
        makeSearch({ serviceDate: "2026-12-18", servicePeriod: "lunch", clientKey: "hmac-a" }),
      ];
      const openings = [
        makeOpening({
          openingKey: "op-b",
          serviceDate: "2026-12-19",
          servicePeriod: "dinner",
          lifecycle: "unfilled",
        }),
        makeOpening({
          openingKey: "op-a",
          serviceDate: "2026-12-18",
          servicePeriod: "lunch",
          lifecycle: "direct_fill",
        }),
      ];

      const report = observeTimeUpgradeOpportunities({ searches, openings }, allowAllAvailability);

      expect(report.byServicePeriod.map((p) => `${p.serviceDate}:${p.servicePeriod}`)).toEqual([
        "2026-12-18:lunch",
        "2026-12-19:dinner",
      ]);
      expect(report.totals.openings.total).toBe(2);
      expect(report.totals.opportunities.wouldCompeteWithDirectFill).toBe(1);
      expect(report.totals.opportunities.singleMoveOnUnfilled).toBe(1);
    });
  });

  describe("read-only observation guarantee (zero writes, zero messages)", () => {
    it("performs zero mutations on frozen inputs and reports zero writes and zero messages", () => {
      const searches = Object.freeze([Object.freeze(makeSearch())]);
      const openings = Object.freeze([Object.freeze(makeOpening())]);
      const evaluate = vi.fn<ReadOnlyAvailabilityPort["evaluate"]>(() => ({ eligible: true }));

      const report = observeTimeUpgradeOpportunities({ searches, openings }, { evaluate });

      expect(report.mode).toBe("observation");
      expect(report.mutationsPerformed).toBe(0);
      expect(report.messagesSent).toBe(0);
      expect(Object.isFrozen(report)).toBe(true);
      expect(Object.isFrozen(report.totals)).toBe(true);
      expect(Object.isFrozen(report.byServicePeriod)).toBe(true);
      expect(evaluate).toHaveBeenCalledTimes(1);
    });

    it("rejects forbidden write or messaging capabilities passed via runtime type escape", () => {
      const writeSpy = vi.fn();
      const sendMessageSpy = vi.fn();
      const unsafePort = {
        evaluate: () => ({ eligible: true as const }),
        writeReservation: writeSpy,
        sendMessage: sendMessageSpy,
      } as unknown as ReadOnlyAvailabilityPort;

      expect(() =>
        observeTimeUpgradeOpportunities(
          { searches: [makeSearch()], openings: [makeOpening()] },
          unsafePort
        )
      ).toThrow(TypeError);

      expect(writeSpy).not.toHaveBeenCalled();
      expect(sendMessageSpy).not.toHaveBeenCalled();
    });
  });

  describe("PII exclusion guarantee", () => {
    it("strips guest identifiers and free-text notes from aggregate reports even when present on inputs", () => {
      const contaminatedSearch = {
        ...makeSearch({ clientKey: "secret-hmac-key", tieBreakKey: "internal-req-42" }),
        name: "Jane Doe",
        email: "jane.doe@example.com",
        phone: "+15551234567",
        guestId: "guest_secret_99",
        notes: "VIP anniversary window booth",
      } as ObservationSearchInput;

      const contaminatedOpening = {
        ...makeOpening({ openingKey: "secret-opening-77" }),
        name: "Previous Guest",
        email: "prev@example.com",
        phone: "+15557654321",
        guestId: "guest_prev_88",
        notes: "Allergic to shellfish",
        reservationId: "res_secret_55",
      } as LiveOpeningInput;

      const report = observeTimeUpgradeOpportunities(
        { searches: [contaminatedSearch], openings: [contaminatedOpening] },
        allowAllAvailability
      );

      const serialized = JSON.stringify(report);
      for (const forbidden of [
        "Jane Doe",
        "jane.doe@example.com",
        "+15551234567",
        "guest_secret_99",
        "VIP anniversary window booth",
        "Previous Guest",
        "prev@example.com",
        "+15557654321",
        "guest_prev_88",
        "Allergic to shellfish",
        "res_secret_55",
        "secret-hmac-key",
        "internal-req-42",
        "secret-opening-77",
        '"name":',
        '"email":',
        '"phone":',
        '"guestId":',
        '"notes":',
        '"clientKey":',
        '"tieBreakKey":',
        '"openingKey":',
        '"reservationId":',
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });
  });
});

describe("compareServicePeriods", () => {
  it("compares baseline and pilot metrics and explicitly labels spend estimates with assumptions", () => {
    const result = compareServicePeriods({
      baseline: {
        servicePeriods: 20,
        uniquePreferences: 240,
        confirmedReservations: 120,
        completedCovers: 400,
        noShows: 8,
        cancellations: 16,
        lateSeatings: 12,
        complaints: 1,
        notificationFailures: 0,
      },
      pilot: {
        servicePeriods: 20,
        uniquePreferences: 250,
        confirmedReservations: 135,
        completedCovers: 420,
        noShows: 9,
        cancellations: 15,
        lateSeatings: 13,
        complaints: 1,
        notificationFailures: 2,
      },
      spendEstimateInput: {
        assumedCheckPerCoverCents: 6500,
        assumptions: ["$65 assumed average check per completed cover; not measured from POS."],
      },
    });

    expect(result.completedCoversPerService).toEqual({
      baseline: 20,
      pilot: 21,
      delta: 1,
      relativeLift: 0.05,
    });
    expect(result.initialConversion.baseline).toBe(0.5);
    expect(result.initialConversion.pilot).toBe(0.54);
    expect(result.initialConversion.delta).toBeCloseTo(0.04, 10);
    expect(result.guardrailDeltas).toEqual({
      noShows: 1,
      cancellations: -1,
      lateSeatings: 1,
      complaints: 0,
      notificationFailures: 2,
    });
    expect(result.spendEstimate).toEqual({
      isEstimate: true,
      incrementalCovers: 20,
      assumedCheckPerCoverCents: 6500,
      estimatedIncrementalRevenueCents: 130_000,
      assumptions: ["$65 assumed average check per completed cover; not measured from POS."],
    });
  });

  it("handles zero denominators without NaN or Infinity", () => {
    const result = compareServicePeriods({
      baseline: {
        servicePeriods: 0,
        uniquePreferences: 0,
        confirmedReservations: 0,
        completedCovers: 0,
        noShows: 0,
        cancellations: 0,
        lateSeatings: 0,
        complaints: 0,
        notificationFailures: 0,
      },
      pilot: {
        servicePeriods: 0,
        uniquePreferences: 0,
        confirmedReservations: 0,
        completedCovers: 0,
        noShows: 0,
        cancellations: 0,
        lateSeatings: 0,
        complaints: 0,
        notificationFailures: 0,
      },
    });

    expect(result.completedCoversPerService.baseline).toBe(0);
    expect(result.completedCoversPerService.pilot).toBe(0);
    expect(result.completedCoversPerService.relativeLift).toBeNull();
    expect(result.initialConversion.baseline).toBe(0);
    expect(result.initialConversion.pilot).toBe(0);
    expect(result.spendEstimate).toBeNull();
  });
});
