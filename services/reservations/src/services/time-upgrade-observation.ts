/**
 * Pure, read-only observation-mode measurement & reporting for reservation time
 * upgrades (#13117, part of #13115).
 *
 * Guarantees:
 * - Zero database writes or mutations (no Prisma client imported or accepted).
 * - Zero outbound messages (no notification dispatcher imported or accepted).
 * - Zero Guest PII in outputs (`name`, `email`, `phone`, `guestId`, `notes`,
 *   and opaque correlation keys are never copied into aggregate reports).
 * - Disjoint lifecycle and outcome buckets to prevent displacement
 *   double-counting.
 * - Deterministic tie-breaking independent of input ordering.
 */

/** Matches `lost-demand.ts` `DEDUPE_TTL_MS`: 30 minutes. */
export const DEFAULT_SEARCH_DEDUPE_WINDOW_MS = 30 * 60 * 1000;

export type OpeningLifecycle = "direct_fill" | "unfilled" | "filled_as_original_slot";

export type AvailabilityRejectionReason =
  "party_size_mismatch" | "pacing" | "tables" | "hours" | "closure" | "cutoff";

export type UnmatchedReason =
  | "no_opening_in_period"
  | "outside_preference_window"
  | "already_filled_directly"
  | "lost_tie_break"
  | AvailabilityRejectionReason;

export const UNMATCHED_REASONS: readonly UnmatchedReason[] = [
  "no_opening_in_period",
  "outside_preference_window",
  "already_filled_directly",
  "lost_tie_break",
  "party_size_mismatch",
  "pacing",
  "tables",
  "hours",
  "closure",
  "cutoff",
] as const;

const REASON_PRECEDENCE: Readonly<Record<UnmatchedReason, number>> = {
  no_opening_in_period: 0,
  outside_preference_window: 1,
  already_filled_directly: 2,
  party_size_mismatch: 3,
  pacing: 4,
  tables: 5,
  hours: 6,
  closure: 7,
  cutoff: 8,
  lost_tie_break: 9,
};

export type AvailabilityDecision =
  | { readonly eligible: true }
  | { readonly eligible: false; readonly reason: AvailabilityRejectionReason };

export interface PreferenceSnapshot {
  readonly venueId: string;
  readonly serviceDate: string;
  readonly servicePeriod: string;
  readonly partySize: number;
  readonly preferredMinMinute: number;
  readonly preferredMaxMinute: number;
  readonly observedAtMs: number;
}

export interface OpeningSnapshot {
  readonly venueId: string;
  readonly serviceDate: string;
  readonly servicePeriod: string;
  readonly startMinute: number;
  readonly minPartySize: number;
  readonly maxPartySize: number;
  readonly releasedAtMs: number;
}

/**
 * Input search / preference observation. `clientKey` and `tieBreakKey` are
 * ephemeral opaque tokens used only inside this call for deduplication and
 * deterministic tie-breaking; they are never emitted in the report.
 */
export interface ObservationSearchInput extends PreferenceSnapshot {
  readonly clientKey: string;
  readonly tieBreakKey: string;
}

export interface LiveOpeningInput extends OpeningSnapshot {
  readonly openingKey: string;
  readonly lifecycle: OpeningLifecycle;
  readonly filledAtMs?: number;
}

/**
 * Read-only availability rule evaluator. Write and messaging properties are
 * typed as `never` so callers cannot pass mutating or notification ports.
 */
export interface ReadOnlyAvailabilityPort {
  evaluate(
    preference: Readonly<PreferenceSnapshot>,
    opening: Readonly<OpeningSnapshot>
  ): AvailabilityDecision;
  readonly writeReservation?: never;
  readonly mutateReservation?: never;
  readonly moveReservation?: never;
  readonly sendMessage?: never;
  readonly sendNotification?: never;
  readonly notifyGuest?: never;
}

const FORBIDDEN_PORT_KEYS = [
  "writeReservation",
  "mutateReservation",
  "moveReservation",
  "sendMessage",
  "sendNotification",
  "notifyGuest",
] as const;

export interface SearchCounts {
  readonly raw: number;
  readonly duplicatesDropped: number;
  readonly uniquePreferences: number;
}

export interface OpeningCounts {
  readonly total: number;
  readonly directFills: number;
  readonly unfilled: number;
  readonly subsequentlyFilledOriginalSlots: number;
  readonly unfilledWithoutMatch: number;
}

export interface OpportunityCounts {
  readonly singleMoveOnUnfilled: number;
  readonly wouldCompeteWithDirectFill: number;
  readonly unmatched: number;
}

export interface CompetingRequestCounts {
  readonly contendedOpenings: number;
  readonly lostTieBreaks: number;
}

export interface AggregateObservationCounts {
  readonly searches: SearchCounts;
  readonly openings: OpeningCounts;
  readonly opportunities: OpportunityCounts;
  readonly competingRequests: CompetingRequestCounts;
  readonly unmatchedReasons: Readonly<Record<UnmatchedReason, number>>;
}

export interface ServicePeriodObservationReport extends AggregateObservationCounts {
  readonly venueId: string;
  readonly serviceDate: string;
  readonly servicePeriod: string;
}

export interface TimeUpgradeObservationReport {
  readonly mode: "observation";
  readonly mutationsPerformed: 0;
  readonly messagesSent: 0;
  readonly dedupeWindowMs: number;
  readonly totals: AggregateObservationCounts;
  readonly byServicePeriod: readonly ServicePeriodObservationReport[];
}

export interface ObservationInput {
  readonly searches: readonly ObservationSearchInput[];
  readonly openings: readonly LiveOpeningInput[];
  readonly dedupeWindowMs?: number;
}

interface PeriodKey {
  venueId: string;
  serviceDate: string;
  servicePeriod: string;
}

interface TrackedPreference {
  readonly snapshot: PreferenceSnapshot;
  readonly tieBreakKey: string;
  matched: boolean;
  highestReason: UnmatchedReason;
}

interface MutableAggregateCounts {
  searches: { raw: number; duplicatesDropped: number; uniquePreferences: number };
  openings: {
    total: number;
    directFills: number;
    unfilled: number;
    subsequentlyFilledOriginalSlots: number;
    unfilledWithoutMatch: number;
  };
  opportunities: {
    singleMoveOnUnfilled: number;
    wouldCompeteWithDirectFill: number;
    unmatched: number;
  };
  competingRequests: { contendedOpenings: number; lostTieBreaks: number };
  unmatchedReasons: Record<UnmatchedReason, number>;
}

function createEmptyCounts(): MutableAggregateCounts {
  return {
    searches: { raw: 0, duplicatesDropped: 0, uniquePreferences: 0 },
    openings: {
      total: 0,
      directFills: 0,
      unfilled: 0,
      subsequentlyFilledOriginalSlots: 0,
      unfilledWithoutMatch: 0,
    },
    opportunities: {
      singleMoveOnUnfilled: 0,
      wouldCompeteWithDirectFill: 0,
      unmatched: 0,
    },
    competingRequests: { contendedOpenings: 0, lostTieBreaks: 0 },
    unmatchedReasons: {
      no_opening_in_period: 0,
      outside_preference_window: 0,
      already_filled_directly: 0,
      lost_tie_break: 0,
      party_size_mismatch: 0,
      pacing: 0,
      tables: 0,
      hours: 0,
      closure: 0,
      cutoff: 0,
    },
  };
}

function freezeCounts(counts: MutableAggregateCounts): AggregateObservationCounts {
  return Object.freeze({
    searches: Object.freeze({ ...counts.searches }),
    openings: Object.freeze({ ...counts.openings }),
    opportunities: Object.freeze({ ...counts.opportunities }),
    competingRequests: Object.freeze({ ...counts.competingRequests }),
    unmatchedReasons: Object.freeze({ ...counts.unmatchedReasons }),
  });
}

function assertReadOnlyPort(port: ReadOnlyAvailabilityPort): void {
  const candidate = port as unknown as Record<string, unknown>;
  for (const key of FORBIDDEN_PORT_KEYS) {
    if (candidate[key] !== undefined) {
      throw new TypeError(
        `Observation mode forbids mutating or messaging port capability: "${key}"`
      );
    }
  }
}

function periodKeyString(k: PeriodKey): string {
  return `${k.venueId}\u0000${k.serviceDate}\u0000${k.servicePeriod}`;
}

function dedupeKeyString(s: ObservationSearchInput): string {
  return [
    s.venueId,
    s.serviceDate,
    s.servicePeriod,
    String(s.partySize),
    String(s.preferredMinMinute),
    String(s.preferredMaxMinute),
    s.clientKey,
  ].join("\u0000");
}

function toPreferenceSnapshot(s: ObservationSearchInput): PreferenceSnapshot {
  return Object.freeze({
    venueId: s.venueId,
    serviceDate: s.serviceDate,
    servicePeriod: s.servicePeriod,
    partySize: s.partySize,
    preferredMinMinute: s.preferredMinMinute,
    preferredMaxMinute: s.preferredMaxMinute,
    observedAtMs: s.observedAtMs,
  });
}

function toOpeningSnapshot(o: LiveOpeningInput): OpeningSnapshot {
  return Object.freeze({
    venueId: o.venueId,
    serviceDate: o.serviceDate,
    servicePeriod: o.servicePeriod,
    startMinute: o.startMinute,
    minPartySize: o.minPartySize,
    maxPartySize: o.maxPartySize,
    releasedAtMs: o.releasedAtMs,
  });
}

function recordHigherReason(pref: TrackedPreference, reason: UnmatchedReason): void {
  if (REASON_PRECEDENCE[reason] > REASON_PRECEDENCE[pref.highestReason]) {
    pref.highestReason = reason;
  }
}

function compareCompetingPreferences(
  opening: OpeningSnapshot,
  a: TrackedPreference,
  b: TrackedPreference
): number {
  const timeDelta = a.snapshot.observedAtMs - b.snapshot.observedAtMs;
  if (timeDelta !== 0) return timeDelta;

  const midpointA = (a.snapshot.preferredMinMinute + a.snapshot.preferredMaxMinute) / 2;
  const midpointB = (b.snapshot.preferredMinMinute + b.snapshot.preferredMaxMinute) / 2;
  const distanceDelta =
    Math.abs(opening.startMinute - midpointA) - Math.abs(opening.startMinute - midpointB);
  if (distanceDelta !== 0) return distanceDelta;

  const fitDelta =
    opening.maxPartySize - a.snapshot.partySize - (opening.maxPartySize - b.snapshot.partySize);
  if (fitDelta !== 0) return fitDelta;

  return a.tieBreakKey.localeCompare(b.tieBreakKey);
}

function addIntoTotals(totals: MutableAggregateCounts, period: MutableAggregateCounts): void {
  totals.searches.raw += period.searches.raw;
  totals.searches.duplicatesDropped += period.searches.duplicatesDropped;
  totals.searches.uniquePreferences += period.searches.uniquePreferences;

  totals.openings.total += period.openings.total;
  totals.openings.directFills += period.openings.directFills;
  totals.openings.unfilled += period.openings.unfilled;
  totals.openings.subsequentlyFilledOriginalSlots +=
    period.openings.subsequentlyFilledOriginalSlots;
  totals.openings.unfilledWithoutMatch += period.openings.unfilledWithoutMatch;

  totals.opportunities.singleMoveOnUnfilled += period.opportunities.singleMoveOnUnfilled;
  totals.opportunities.wouldCompeteWithDirectFill +=
    period.opportunities.wouldCompeteWithDirectFill;
  totals.opportunities.unmatched += period.opportunities.unmatched;

  totals.competingRequests.contendedOpenings += period.competingRequests.contendedOpenings;
  totals.competingRequests.lostTieBreaks += period.competingRequests.lostTieBreaks;

  for (const reason of UNMATCHED_REASONS) {
    totals.unmatchedReasons[reason] += period.unmatchedReasons[reason];
  }
}

/**
 * Evaluates live openings against deduplicated Guest preferences in strict
 * read-only observation mode. Neither mutates inputs nor emits any Guest PII.
 */
export function observeTimeUpgradeOpportunities(
  input: Readonly<ObservationInput>,
  port: ReadOnlyAvailabilityPort
): TimeUpgradeObservationReport {
  assertReadOnlyPort(port);

  const dedupeWindowMs = input.dedupeWindowMs ?? DEFAULT_SEARCH_DEDUPE_WINDOW_MS;
  const periods = new Map<
    string,
    {
      key: PeriodKey;
      counts: MutableAggregateCounts;
      preferences: TrackedPreference[];
      openings: LiveOpeningInput[];
    }
  >();

  const ensurePeriod = (key: PeriodKey) => {
    const id = periodKeyString(key);
    let bucket = periods.get(id);
    if (!bucket) {
      bucket = {
        key: {
          venueId: key.venueId,
          serviceDate: key.serviceDate,
          servicePeriod: key.servicePeriod,
        },
        counts: createEmptyCounts(),
        preferences: [],
        openings: [],
      };
      periods.set(id, bucket);
    }
    return bucket;
  };

  // Sort searches deterministically before deduplicating so input order never changes results.
  const sortedSearches = [...input.searches].sort(
    (a, b) => a.observedAtMs - b.observedAtMs || a.tieBreakKey.localeCompare(b.tieBreakKey)
  );
  const lastAcceptedAt = new Map<string, number>();

  for (const search of sortedSearches) {
    const bucket = ensurePeriod(search);
    bucket.counts.searches.raw += 1;

    const dedupeKey = dedupeKeyString(search);
    const previous = lastAcceptedAt.get(dedupeKey);
    if (previous !== undefined && search.observedAtMs - previous < dedupeWindowMs) {
      bucket.counts.searches.duplicatesDropped += 1;
      continue;
    }

    lastAcceptedAt.set(dedupeKey, search.observedAtMs);
    bucket.counts.searches.uniquePreferences += 1;
    bucket.preferences.push({
      snapshot: toPreferenceSnapshot(search),
      tieBreakKey: search.tieBreakKey,
      matched: false,
      highestReason: "no_opening_in_period",
    });
  }

  for (const opening of input.openings) {
    const bucket = ensurePeriod(opening);
    bucket.openings.push(opening);
    bucket.counts.openings.total += 1;
    if (opening.lifecycle === "direct_fill") {
      bucket.counts.openings.directFills += 1;
    } else if (opening.lifecycle === "unfilled") {
      bucket.counts.openings.unfilled += 1;
    } else {
      bucket.counts.openings.subsequentlyFilledOriginalSlots += 1;
    }
  }

  const orderedPeriods = [...periods.values()].sort(
    (a, b) =>
      a.key.venueId.localeCompare(b.key.venueId) ||
      a.key.serviceDate.localeCompare(b.key.serviceDate) ||
      a.key.servicePeriod.localeCompare(b.key.servicePeriod)
  );

  const totals = createEmptyCounts();
  const byServicePeriod: ServicePeriodObservationReport[] = [];

  for (const bucket of orderedPeriods) {
    const sortedOpenings = [...bucket.openings].sort(
      (a, b) =>
        a.releasedAtMs - b.releasedAtMs ||
        a.startMinute - b.startMinute ||
        a.openingKey.localeCompare(b.openingKey)
    );

    for (const opening of sortedOpenings) {
      // Vacated original slots are counted separately and never matched as new move targets.
      if (opening.lifecycle === "filled_as_original_slot") continue;

      const openingSnapshot = toOpeningSnapshot(opening);
      const contenders: TrackedPreference[] = [];

      for (const pref of bucket.preferences) {
        if (pref.matched) continue;

        if (
          opening.startMinute < pref.snapshot.preferredMinMinute ||
          opening.startMinute > pref.snapshot.preferredMaxMinute
        ) {
          recordHigherReason(pref, "outside_preference_window");
          continue;
        }

        if (
          opening.lifecycle === "direct_fill" &&
          opening.filledAtMs !== undefined &&
          pref.snapshot.observedAtMs > opening.filledAtMs
        ) {
          recordHigherReason(pref, "already_filled_directly");
          continue;
        }

        const verdict = port.evaluate(pref.snapshot, openingSnapshot);
        if (!verdict.eligible) {
          recordHigherReason(pref, verdict.reason);
          continue;
        }

        contenders.push(pref);
      }

      if (contenders.length === 0) {
        if (opening.lifecycle === "unfilled") {
          bucket.counts.openings.unfilledWithoutMatch += 1;
        }
        continue;
      }

      contenders.sort((a, b) => compareCompetingPreferences(openingSnapshot, a, b));
      const winner = contenders[0];
      if (!winner) continue;

      winner.matched = true;
      if (opening.lifecycle === "direct_fill") {
        bucket.counts.opportunities.wouldCompeteWithDirectFill += 1;
      } else {
        bucket.counts.opportunities.singleMoveOnUnfilled += 1;
      }

      if (contenders.length > 1) {
        bucket.counts.competingRequests.contendedOpenings += 1;
        const losers = contenders.slice(1);
        bucket.counts.competingRequests.lostTieBreaks += losers.length;
        for (const loser of losers) {
          recordHigherReason(loser, "lost_tie_break");
        }
      }
    }

    for (const pref of bucket.preferences) {
      if (pref.matched) continue;
      bucket.counts.opportunities.unmatched += 1;
      bucket.counts.unmatchedReasons[pref.highestReason] += 1;
    }

    addIntoTotals(totals, bucket.counts);
    byServicePeriod.push(
      Object.freeze({
        venueId: bucket.key.venueId,
        serviceDate: bucket.key.serviceDate,
        servicePeriod: bucket.key.servicePeriod,
        ...freezeCounts(bucket.counts),
      })
    );
  }

  return Object.freeze({
    mode: "observation" as const,
    mutationsPerformed: 0 as const,
    messagesSent: 0 as const,
    dedupeWindowMs,
    totals: freezeCounts(totals),
    byServicePeriod: Object.freeze(byServicePeriod),
  });
}

export interface ServicePeriodHealthSnapshot {
  readonly servicePeriods: number;
  readonly uniquePreferences: number;
  readonly confirmedReservations: number;
  readonly completedCovers: number;
  readonly noShows: number;
  readonly cancellations: number;
  readonly lateSeatings: number;
  readonly complaints: number;
  readonly notificationFailures: number;
}

export interface SpendEstimateInput {
  readonly assumedCheckPerCoverCents: number;
  readonly assumptions: readonly string[];
}

export interface SpendEstimateReport {
  readonly isEstimate: true;
  readonly incrementalCovers: number;
  readonly assumedCheckPerCoverCents: number;
  readonly estimatedIncrementalRevenueCents: number;
  readonly assumptions: readonly string[];
}

export interface PilotComparisonInput {
  readonly baseline: ServicePeriodHealthSnapshot;
  readonly pilot: ServicePeriodHealthSnapshot;
  readonly spendEstimateInput?: SpendEstimateInput;
}

export interface PilotComparisonReport {
  readonly completedCoversPerService: {
    readonly baseline: number;
    readonly pilot: number;
    readonly delta: number;
    readonly relativeLift: number | null;
  };
  readonly initialConversion: {
    readonly baseline: number;
    readonly pilot: number;
    readonly delta: number;
  };
  readonly guardrailDeltas: {
    readonly noShows: number;
    readonly cancellations: number;
    readonly lateSeatings: number;
    readonly complaints: number;
    readonly notificationFailures: number;
  };
  readonly spendEstimate: SpendEstimateReport | null;
}

function safeRate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

/**
 * Compares matched baseline and pilot service-period aggregates. Spend figures
 * are never fabricated and are emitted only with `isEstimate: true` and their
 * explicit assumptions list.
 */
export function compareServicePeriods(
  input: Readonly<PilotComparisonInput>
): PilotComparisonReport {
  const baselineCoversPerService = safeRate(
    input.baseline.completedCovers,
    input.baseline.servicePeriods
  );
  const pilotCoversPerService = safeRate(input.pilot.completedCovers, input.pilot.servicePeriods);
  const coverDelta = pilotCoversPerService - baselineCoversPerService;

  const baselineConversion = safeRate(
    input.baseline.confirmedReservations,
    input.baseline.uniquePreferences
  );
  const pilotConversion = safeRate(
    input.pilot.confirmedReservations,
    input.pilot.uniquePreferences
  );

  const incrementalCovers = input.pilot.completedCovers - input.baseline.completedCovers;
  const spendEstimate: SpendEstimateReport | null = input.spendEstimateInput
    ? Object.freeze({
        isEstimate: true as const,
        incrementalCovers,
        assumedCheckPerCoverCents: input.spendEstimateInput.assumedCheckPerCoverCents,
        estimatedIncrementalRevenueCents:
          incrementalCovers * input.spendEstimateInput.assumedCheckPerCoverCents,
        assumptions: Object.freeze([...input.spendEstimateInput.assumptions]),
      })
    : null;

  return Object.freeze({
    completedCoversPerService: Object.freeze({
      baseline: baselineCoversPerService,
      pilot: pilotCoversPerService,
      delta: coverDelta,
      relativeLift: baselineCoversPerService === 0 ? null : coverDelta / baselineCoversPerService,
    }),
    initialConversion: Object.freeze({
      baseline: baselineConversion,
      pilot: pilotConversion,
      delta: pilotConversion - baselineConversion,
    }),
    guardrailDeltas: Object.freeze({
      noShows: input.pilot.noShows - input.baseline.noShows,
      cancellations: input.pilot.cancellations - input.baseline.cancellations,
      lateSeatings: input.pilot.lateSeatings - input.baseline.lateSeatings,
      complaints: input.pilot.complaints - input.baseline.complaints,
      notificationFailures: input.pilot.notificationFailures - input.baseline.notificationFailures,
    }),
    spendEstimate,
  });
}
