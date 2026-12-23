import type { GateId, ReasonCode, SoftCode } from "./reason-codes.js";
import type { ServiceDate } from "../types.js";
import type { EngineTable, ResolvedCombinationMatch } from "../slots.js";

/** The booking window a guest is held to, supplied by the caller (it is a venue setting). */
export interface TraceWindow {
  /** Earliest bookable instant (inclusive). */
  earliest: Date;
  /** Last bookable venue-local date, inclusive; null = unbounded. */
  latestLocalDate: string | null;
}

export type GateFacts = Record<string, string | number | boolean | null>;

export type StepStatus = "pass" | "stop" | "soft" | "skipped" | "not_reached";

export interface GateStep {
  gate: GateId;
  /** 1 to 8, the gate's place in the pipeline. */
  index: number;
  status: StepStatus;
  /** Set when the status is `stop` or `soft`. */
  code?: ReasonCode;
  /** Why the gate did not run: `phone_channel`, `not_supplied` or `no_service_at_time`. */
  skipped?: string;
  /** What the gate checked and the venue setting that decided it. */
  facts: GateFacts;
}

/** Facts the engine cannot compute; the caller supplies them. A missing fact skips its gate. */
export interface PipelineFacts {
  /** The guest booking window. The phone channel skips it (ADR-038). */
  window?: TraceWindow;
  guest?: { audienceAllowed: boolean; underCap: boolean };
}

export interface PipelineResult {
  outcome: "available" | "unavailable" | "needs_override";
  /** The one reason for a refusal, or the first soft limit awaiting an override. */
  code?: ReasonCode;
  /** The gate that decided a refusal or raised the first soft limit. */
  stoppedAt?: number;
  /** Soft limits hit, in gate order. */
  softLimits: SoftCode[];
  /** Soft limits a staff reason overrode. */
  overridden?: SoftCode[];
  serviceDate: ServiceDate;
  /** Minutes past the service day's midnight; may exceed 1440. */
  minute: number;
  venueServiceId?: string;
  guestMessage?: string;
  steps: GateStep[];
}

export interface SlotPipelineEvaluation {
  result: PipelineResult;
  tables: EngineTable[];
  combinations: ResolvedCombinationMatch[];
}
