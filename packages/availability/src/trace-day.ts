import type { GateStep, PipelineResult, TraceWindow } from "./pipeline/run-pipeline.js";
import type { BookingChannel } from "./slots.js";
import type { ResolvedClosure, ResolvedDay } from "./types.js";

export type { TraceWindow };

export interface TraceOptions {
  partySize: number;
  now: Date;
  /** Defaults to `online`, the guest-facing listing. */
  channel?: BookingChannel;
  window?: TraceWindow;
  /** Preferred floor-plan section; when set, only tables/combinations in this section count (#10485). */
  sectionId?: string | null;
}

export type TraceReason =
  | { code: "booking_paused"; channel: BookingChannel }
  | { code: "channel_not_offered"; channel: BookingChannel }
  | (Pick<ResolvedClosure, "ruleId" | "targetKind" | "from" | "to"> & { code: "closure" })
  | { code: "nonexistent_local_time" }
  | { code: "no_suitable_table"; partySize: number }
  | { code: "before_earliest"; earliest: string }
  | { code: "after_latest_date"; latestLocalDate: string }
  | { code: "no_free_table"; suitableTables: number }
  | {
      code: "party_size";
      partySize: number;
      maxPartySize: number;
      /** Set only when the party is under the service's smallest party. */
      minPartySize?: number;
    }
  | {
      code: "pacing";
      scope: "venue" | "service";
      limit: number;
      windowMinutes: number;
      covers: number;
      partySize: number;
    };

export interface TracedTime {
  serviceId: string;
  serviceName: string;
  /** Minutes past the service day's midnight; may exceed 1440. */
  minute: number;
  /** Venue-local wall time, en-US (the structured `minute` is the source). */
  time: string;
  /** The instant, ISO 8601; null when the venue clock skips that time. */
  startsAt: string | null;
  outcome: "bookable" | "removed";
  reason?: TraceReason;
}

export interface DayTrace {
  day: ResolvedDay;
  times: TracedTime[];
}

function pacingReason(step: GateStep | undefined, partySize: number): TraceReason {
  const facts = step?.facts ?? {};
  return {
    code: "pacing",
    scope: facts.pacingScope === "service" ? "service" : "venue",
    limit: Number(facts.pacingLimit ?? 0),
    windowMinutes: Number(facts.pacingWindowMinutes ?? 15),
    covers: Number(facts.pacingCovers ?? 0),
    partySize,
  };
}

export function reasonFromPipeline(
  result: PipelineResult,
  day: ResolvedDay,
  channel: BookingChannel,
  partySize: number,
  suitable: number
): TraceReason | undefined {
  if (result.outcome === "available") return undefined;
  if (result.outcome === "needs_override") {
    return result.softLimits.includes("pacing")
      ? pacingReason(result.steps[7], partySize)
      : undefined;
  }

  const step = result.stoppedAt !== undefined ? result.steps[result.stoppedAt - 1] : undefined;
  const facts = step?.facts ?? {};
  switch (result.code) {
    case "booking_off":
      return { code: "booking_paused", channel };
    case "too_soon":
      return { code: "before_earliest", earliest: String(facts.earliest ?? "") };
    case "too_far":
      return { code: "after_latest_date", latestLocalDate: String(facts.latestLocalDate ?? "") };
    case "closed": {
      const ruleId = typeof facts.ruleId === "string" ? facts.ruleId : undefined;
      const band = day.closures.find((b) =>
        ruleId ? b.ruleId === ruleId : b.targetKind === "venue"
      );
      return {
        code: "closure",
        ruleId: band?.ruleId ?? ruleId ?? "",
        targetKind: band?.targetKind ?? "venue",
        from: band?.from ?? 0,
        to: band?.to ?? 2880,
      };
    }
    case "channel_not_offered":
      return { code: "channel_not_offered", channel };
    case "party_size": {
      const min = Number(facts.minPartySize ?? 0);
      return {
        code: "party_size",
        partySize,
        maxPartySize: Number(facts.maxPartySize ?? 0),
        ...(partySize < min ? { minPartySize: min } : {}),
      };
    }
    case "blocked":
      return {
        code: "closure",
        ruleId: String(facts.ruleId ?? ""),
        targetKind: facts.targetKind as ResolvedClosure["targetKind"],
        from: Number(facts.from ?? 0),
        to: Number(facts.to ?? 0),
      };
    case "no_table":
      return suitable === 0
        ? { code: "no_suitable_table", partySize }
        : { code: "no_free_table", suitableTables: suitable };
    case "pacing":
      return pacingReason(result.steps[7], partySize);
    default:
      return undefined;
  }
}
