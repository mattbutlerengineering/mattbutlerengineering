import {
  blockedTableIdsAt,
  filterSuitableCombinations,
  filterSuitableTables,
  localDateTimeOf,
  runPipeline,
  serviceDayInstant,
  type BookingSnapshot,
  type PipelineResult,
  type ReasonCode,
  type Slot,
} from "@mbe/availability";
import type {
  TimeWaitlistEligibleReason,
  TimeWaitlistEligibleSlot,
  VenueSettings,
} from "@mbe/types";
import { isWaitlistPaused } from "./availability-notices.js";
import { bookingWindow } from "./slot-rules.js";

/** Pipeline refusal codes that mean the venue is full and waitlist is allowed (ADR-042). */
const TIME_WAITLIST_ELIGIBLE_CODES: ReadonlySet<ReasonCode> = new Set(["no_table", "pacing"]);

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseRequestedTimeMinute(requestedTime: string): number | null {
  const match = HHMM_RE.exec(requestedTime);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

export function formatMinuteHHMM(minute: number): string {
  const normalized = ((minute % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, "0");
  const mm = String(normalized % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export type TimeWaitlistIneligibleReason =
  "invalid_time" | "past_date" | "waitlist_closed" | "party_unseatable" | "available" | ReasonCode;

export type TimeWaitlistEligibilityVerdict =
  | {
      eligible: true;
      code: TimeWaitlistEligibleReason;
      start: Date;
      pipeline: PipelineResult;
    }
  | {
      eligible: false;
      reason: TimeWaitlistIneligibleReason;
      pipeline?: PipelineResult;
    };

export interface EvaluateTimeWaitlistInput {
  snapshot: BookingSnapshot;
  venueSettings: VenueSettings | null;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  now: Date;
}

/**
 * Pure ADR-042 eligibility check. Runs the full availability pipeline for
 * `(serviceDate, requestedTime, partySize)` and admits a join ONLY when:
 * 1. staff have not paused the waitlist on `serviceDate`, for the day or for right now,
 * 2. at least one bookable table at the venue can seat `partySize`,
 * 3. the pipeline refuses with `no_table` or `pacing` (never `available`,
 *    closures, blocks, out-of-window, off-grid, channel-off, or party-size), and
 * 4. when refused for `no_table`, at least one suitable table is unblocked at
 *    that time (blocking every suitable table is a block, not full capacity).
 */
export function evaluateTimeWaitlistEligibility(
  input: EvaluateTimeWaitlistInput
): TimeWaitlistEligibilityVerdict {
  const { snapshot, venueSettings, serviceDate, requestedTime, partySize, now } = input;
  const minute = parseRequestedTimeMinute(requestedTime);
  if (minute === null) return { eligible: false, reason: "invalid_time" };

  const today = localDateTimeOf(now, snapshot.timezone).date;
  if (serviceDate < today) return { eligible: false, reason: "past_date" };

  const start = serviceDayInstant(serviceDate, minute, snapshot.timezone);
  if (!start) return { eligible: false, reason: "outside_service" };

  if (isWaitlistPaused(snapshot, serviceDate, now)) {
    return { eligible: false, reason: "waitlist_closed" };
  }

  const suitable = filterSuitableTables(snapshot.tables, partySize);
  const suitableCombos = filterSuitableCombinations(
    snapshot.combinations,
    snapshot.tables,
    partySize
  );
  if (suitable.length === 0 && suitableCombos.length === 0) {
    return { eligible: false, reason: "party_unseatable" };
  }

  const window = (({ earliest, latestLocalDate }) => ({ earliest, latestLocalDate }))(
    bookingWindow(venueSettings, now, snapshot.timezone)
  );

  const pipeline = runPipeline(snapshot, { start, partySize, channel: "online" }, now, { window });

  if (pipeline.outcome === "available") {
    return { eligible: false, reason: "available", pipeline };
  }

  if (
    pipeline.outcome !== "unavailable" ||
    !pipeline.code ||
    !TIME_WAITLIST_ELIGIBLE_CODES.has(pipeline.code)
  ) {
    return { eligible: false, reason: pipeline.code ?? "outside_service", pipeline };
  }

  if (pipeline.code === "no_table") {
    const blocked = blockedTableIdsAt(snapshot, start);
    const allTablesBlocked = suitable.every((t) => blocked.has(t.id));
    const allCombosBlocked = suitableCombos.every((c) => c.tableIds.some((id) => blocked.has(id)));
    if (allTablesBlocked && allCombosBlocked) {
      return { eligible: false, reason: "blocked", pipeline };
    }
  }

  return {
    eligible: true,
    code: pipeline.code as TimeWaitlistEligibleReason,
    start,
    pipeline,
  };
}

/**
 * Derives the day's time-based waitlist eligible seatings from an already-loaded
 * snapshot and its offered slots (for `GET /public/v1/venues/:slug/availability`).
 * Re-verifies each unavailable slot through {@link evaluateTimeWaitlistEligibility}
 * so the listing and join gate can never disagree.
 */
export function computeWaitlistEligibleTimes(params: {
  snapshot: BookingSnapshot;
  venueSettings: VenueSettings | null;
  serviceDate: string;
  partySize: number;
  offered: readonly Slot[];
  serviceNames: ReadonlyMap<string, string>;
  now: Date;
}): TimeWaitlistEligibleSlot[] {
  const { snapshot, venueSettings, serviceDate, partySize, offered, serviceNames, now } = params;

  if (isWaitlistPaused(snapshot, serviceDate, now)) return [];
  if (
    filterSuitableTables(snapshot.tables, partySize).length === 0 &&
    filterSuitableCombinations(snapshot.combinations, snapshot.tables, partySize).length === 0
  ) {
    return [];
  }

  const eligible: TimeWaitlistEligibleSlot[] = [];
  for (const slot of offered) {
    if (slot.available) continue;
    if (slot.reason !== "no_table" && slot.reason !== "pacing") continue;
    // Same-day local HH:mm only; past-midnight seatings (minute >= 1440) still belong to
    // serviceDate (ADR-029) and are not addressable as same-day HH:mm.
    if (slot.minute >= 1440) continue;

    const requestedTime = formatMinuteHHMM(slot.minute);
    const verdict = evaluateTimeWaitlistEligibility({
      snapshot,
      venueSettings,
      serviceDate,
      requestedTime,
      partySize,
      now,
    });
    if (!verdict.eligible) continue;

    const name = serviceNames.get(slot.venueServiceId);
    eligible.push({
      time: requestedTime,
      start: slot.start.toISOString(),
      reason: verdict.code,
      ...(name ? { service: { id: slot.venueServiceId, name } } : {}),
    });
  }
  return eligible;
}
