import type { ServiceDate } from "../types.js";
import {
  judge,
  listSlots,
  type BookingChannel,
  type BookingRequest,
  type BookingSnapshot,
  type HardReason,
  type Slot,
  type Verdict,
} from "../slots.js";
import {
  traceDay,
  type DayTrace,
  type TraceOptions,
  type TracedTime,
  type TraceReason,
} from "../trace-day.js";
import type { ReasonCode } from "./reason-codes.js";
import { runPipeline, type PipelineFacts, type PipelineResult } from "./run-pipeline.js";

/**
 * Shadow mode (ADR-037): `judge` stays the answer, the pipeline runs beside it,
 * and any disagreement is handed to a logger. A caller switches to the pipeline
 * only when its log is clean.
 */

const WINDOW_OR_DAY: ReasonCode[] = [
  "booking_off",
  "not_released",
  "too_soon",
  "too_far",
  "closed",
  "channel_not_offered",
];

/** The pipeline codes each of today's hard reasons may become. `outside_service` also splits into `after_last_seating` (ADR-039). */
const LEGACY_HARD_CODES: Record<HardReason, ReasonCode[]> = {
  closed: WINDOW_OR_DAY,
  booking_closed: WINDOW_OR_DAY,
  outside_service: ["outside_service", "after_last_seating"],
  table_blocked: ["no_table", "blocked"],
  table_unavailable: ["no_table"],
  conflict: ["no_table"],
};

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Why the pipeline's answer differs from `judge`'s, or null when they agree. */
export function pipelineDisagreement(
  legacy: Verdict,
  result: PipelineResult,
  channel: BookingChannel
): string | null {
  switch (legacy.kind) {
    case "ok":
      return result.outcome === "available" && result.softLimits.length === 0
        ? null
        : `outcome: judge ok, pipeline ${result.outcome}`;
    case "ok_with_override":
      return result.outcome === "available" && sameSet(legacy.limits, result.overridden ?? [])
        ? null
        : `outcome: judge ok_with_override, pipeline ${result.outcome}`;
    case "soft":
      // A soft limit asks staff for a reason and is a plain refusal for a guest (ADR-039).
      if (result.outcome !== (channel === "phone" ? "needs_override" : "unavailable"))
        return `outcome: judge soft, pipeline ${result.outcome}`;
      // The refusal must be the soft limit itself, not a hard stop that came after it.
      if (result.code && !(result.softLimits as readonly ReasonCode[]).includes(result.code))
        return `code: judge soft, pipeline ${result.code}`;
      return sameSet(legacy.limits, result.softLimits)
        ? null
        : `limits: judge ${legacy.limits.join("+")}, pipeline ${result.softLimits.join("+")}`;
    case "hard":
      if (result.outcome !== "unavailable")
        return `outcome: judge hard, pipeline ${result.outcome}`;
      return result.code && LEGACY_HARD_CODES[legacy.reason].includes(result.code)
        ? null
        : `code: judge ${legacy.reason}, pipeline ${result.code ?? "none"}`;
  }
}

export interface ShadowMismatch {
  legacy: Verdict;
  pipeline?: PipelineResult;
  reason: string;
}

/** `judge`'s verdict, with the pipeline run beside it. Never throws on the pipeline's account. */
export function shadowJudge(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  now: Date,
  onMismatch: (mismatch: ShadowMismatch) => void,
  run: (
    snapshot: BookingSnapshot,
    request: BookingRequest,
    now: Date,
    facts?: PipelineFacts
  ) => PipelineResult = runPipeline,
  facts: PipelineFacts = {},
  onCompared?: () => void
): Verdict {
  const legacy = judge(snapshot, request, now);
  onCompared?.();
  try {
    const pipeline = run(snapshot, request, now, facts);
    const reason = pipelineDisagreement(legacy, pipeline, request.channel);
    if (reason) onMismatch({ legacy, pipeline, reason });
  } catch (error) {
    onMismatch({
      legacy,
      reason: `pipeline threw: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
  return legacy;
}

/** Why the pipeline's answer for one listed seating differs from `listSlots`', or null when they agree. */
export function slotDisagreement(slot: Slot, result: PipelineResult): string | null {
  if (slot.available) {
    return result.outcome === "available" && result.softLimits.length === 0
      ? null
      : `slot: listSlots open, pipeline ${result.outcome}${result.code ? ` ${result.code}` : ""}`;
  }
  const expected: ReasonCode[] = slot.reason === "pacing" ? ["pacing"] : ["no_table", "blocked"];
  return result.outcome !== "available" && result.code && expected.includes(result.code)
    ? null
    : `slot: listSlots ${slot.reason ?? "closed"}, pipeline ${result.outcome} ${result.code ?? "none"}`;
}

export interface SlotShadowMismatch {
  slot: Slot;
  pipeline?: PipelineResult;
  reason: string;
}

/** `listSlots`' answer, with the pipeline run for each seating beside it. Never throws on the pipeline's account. */
export function shadowListSlots(
  snapshot: BookingSnapshot,
  serviceDate: ServiceDate,
  partySize: number,
  channel: BookingChannel,
  now: Date,
  onMismatch: (mismatch: SlotShadowMismatch) => void,
  run: (
    snapshot: BookingSnapshot,
    request: BookingRequest,
    now: Date,
    facts?: PipelineFacts
  ) => PipelineResult = runPipeline,
  onCompared?: () => void
): Slot[] {
  const slots = listSlots(snapshot, serviceDate, partySize, channel, now);
  for (const slot of slots) {
    onCompared?.();
    try {
      const pipeline = run(snapshot, { start: slot.start, partySize, channel }, now);
      const reason = slotDisagreement(slot, pipeline);
      if (reason) onMismatch({ slot, pipeline, reason });
    } catch (error) {
      onMismatch({
        slot,
        reason: `pipeline threw: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return slots;
}

/** The pipeline codes each of the trace's removal reasons may become. */
const TRACE_CODES: Record<TraceReason["code"], ReasonCode[]> = {
  booking_paused: WINDOW_OR_DAY,
  channel_not_offered: WINDOW_OR_DAY,
  closure: WINDOW_OR_DAY,
  nonexistent_local_time: [],
  no_suitable_table: ["party_size", "no_table"],
  before_earliest: ["too_soon"],
  after_latest_date: ["too_far"],
  no_free_table: ["no_table", "blocked"],
  pacing: ["pacing"],
};

/** Why the pipeline's answer for one traced time differs from `traceDay`'s, or null when they agree. */
export function traceDisagreement(time: TracedTime, result: PipelineResult): string | null {
  if (time.outcome === "bookable") {
    return result.outcome === "available" && result.softLimits.length === 0
      ? null
      : `trace: bookable, pipeline ${result.outcome}${result.code ? ` ${result.code}` : ""}`;
  }
  const code = time.reason?.code;
  const expected = code ? TRACE_CODES[code] : [];
  return result.outcome !== "available" && result.code && expected.includes(result.code)
    ? null
    : `trace: removed ${code ?? "unknown"}, pipeline ${result.outcome} ${result.code ?? "none"}`;
}

export interface TraceShadowMismatch {
  time: TracedTime;
  pipeline?: PipelineResult;
  reason: string;
}

/** `traceDay`'s answer, with the pipeline run for each time beside it. Never throws on the pipeline's account. */
export function shadowTraceDay(
  snapshot: BookingSnapshot,
  serviceDate: ServiceDate,
  options: TraceOptions,
  onMismatch: (mismatch: TraceShadowMismatch) => void,
  run: (
    snapshot: BookingSnapshot,
    request: BookingRequest,
    now: Date,
    facts?: PipelineFacts
  ) => PipelineResult = runPipeline,
  onCompared?: () => void
): DayTrace {
  const trace = traceDay(snapshot, serviceDate, options);
  const channel = options.channel ?? "online";
  for (const time of trace.times) {
    // A time the venue clock skips has no instant to ask about.
    if (!time.startsAt) continue;
    onCompared?.();
    try {
      const pipeline = run(
        snapshot,
        { start: new Date(time.startsAt), partySize: options.partySize, channel },
        options.now,
        { window: options.window }
      );
      const reason = traceDisagreement(time, pipeline);
      if (reason) onMismatch({ time, pipeline, reason });
    } catch (error) {
      onMismatch({
        time,
        reason: `pipeline threw: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return trace;
}
