import {
  addDays,
  localDateTimeOf,
  runPipeline,
  runPipelineV2,
  serviceDayInstant,
} from "@mbe/availability";
import type { PipelineResult } from "@mbe/availability";
import type { WalkQuery, WalkResult } from "@mbe/types";
import { bookingWindow } from "./slot-rules.js";
import { VenueNotFoundError, loadAvailabilitySnapshot } from "./availability-snapshot.js";

export type WalkOutcome =
  | { kind: "ok"; result: WalkResult }
  | { kind: "venue_not_found" }
  /** The venue's clock skips this time (a spring-forward gap), so there is no instant to ask about. */
  | { kind: "nonexistent_time" };

const MINUTES_PER_HOUR = 60;

function minuteOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * MINUTES_PER_HOUR + minutes;
}

function toWalkResult(query: WalkQuery, result: PipelineResult): WalkResult {
  const { date, time, partySize, channel } = query;
  return {
    request: { date, time, partySize, channel },
    outcome: result.outcome,
    ...(result.code ? { code: result.code } : {}),
    ...(result.stoppedAt !== undefined ? { stoppedAt: result.stoppedAt } : {}),
    softLimits: result.softLimits,
    serviceDate: result.serviceDate,
    minute: result.minute,
    ...(result.venueServiceId ? { venueServiceId: result.venueServiceId } : {}),
    ...(result.guestMessage ? { guestMessage: result.guestMessage } : {}),
    steps: result.steps,
  };
}

/**
 * One request through the availability pipeline (ADR-037), with each gate's record. Read-only.
 * Callers must be inside the venue's context (`venueScoped`).
 *
 * The booking window is passed in as a plain fact for the guest channel; the phone channel skips
 * it (ADR-038). A past date is walked with no window, as the day trace does.
 */
export async function walkAvailabilityRequest(
  venueId: string,
  query: WalkQuery,
  now: Date
): Promise<WalkOutcome> {
  let loaded;
  try {
    loaded = await loadAvailabilitySnapshot(venueId, addDays(query.date, -1), query.date, now);
  } catch (error) {
    if (error instanceof VenueNotFoundError) return { kind: "venue_not_found" };
    throw error;
  }
  const { snapshot, snapshotV2, venueSettings } = loaded;
  const timezone = snapshotV2 ? snapshotV2.timezone : snapshot.timezone;
  const start = serviceDayInstant(query.date, minuteOf(query.time), timezone);
  if (!start) return { kind: "nonexistent_time" };

  const isPast = query.date < localDateTimeOf(now, timezone).date;
  const window = isPast
    ? undefined
    : (({ earliest, latestLocalDate }) => ({ earliest, latestLocalDate }))(
        bookingWindow(venueSettings, now, timezone)
      );
  const result = snapshotV2
    ? runPipelineV2(
        snapshotV2,
        { start, partySize: query.partySize, channel: query.channel },
        now,
        { window }
      )
    : runPipeline(snapshot, { start, partySize: query.partySize, channel: query.channel }, now, {
        window,
      });
  return { kind: "ok", result: toWalkResult(query, result) };
}
