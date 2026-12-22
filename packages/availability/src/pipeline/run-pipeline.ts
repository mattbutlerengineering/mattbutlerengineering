import { localDateTimeOf, serviceDayInstant } from "../instant.js";
import {
  createDayResolver,
  resolveDaySummary,
  type AvailabilitySnapshot,
  type ResolvedClosure,
  type ResolvedDaySummary,
} from "../resolve-day.js";
import { pacingRefusal } from "../slot-rules.js";
import {
  closesSeating,
  evaluateSlotTables,
  isSeatingMinute,
  keptThroughClosureWith,
  owningServiceDayWith,
  type BookingRequest,
  type BookingSnapshot,
  type DayResolver,
  type EngineTable,
  type ResolvedCombinationMatch,
} from "../slots.js";
import type { ResolvedService, ServiceDate } from "../types.js";
import { GATES, type GateId, type ReasonCode, type SoftCode } from "./reason-codes.js";

/** The booking window a guest is held to, supplied by the caller (it is a venue setting). */
export interface TraceWindow {
  /** Earliest bookable instant (inclusive). */
  earliest: Date;
  /** Last bookable venue-local date, inclusive; null = unbounded. */
  latestLocalDate: string | null;
}

/**
 * The availability pipeline (ADR-037): one request through eight gates, in
 * order. A hard stop ends the run. A soft limit is noted and the run carries
 * on (ADR-039), except a guest past last seating, which stops at gate 5. Every
 * gate leaves a step record, which is data, never prose.
 */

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

type GateOutcome = Omit<GateStep, "gate" | "index">;

interface Context {
  snapshot: BookingSnapshot;
  request: BookingRequest;
  now: Date;
  facts: PipelineFacts;
  serviceDate: ServiceDate;
  minute: number;
  day: ResolvedDaySummary;
  /** A booking kept through a closure is judged against the day as planned. */
  kept: boolean;
  plannedServiceId: string | undefined;
  service: ResolvedService | undefined;
  capacityTables?: { tables: EngineTable[]; combinations: ResolvedCombinationMatch[] };
}

const pass = (facts: GateFacts = {}): GateOutcome => ({ status: "pass", facts });
const stop = (code: ReasonCode, facts: GateFacts = {}): GateOutcome => ({
  status: "stop",
  code,
  facts,
});
const soft = (code: SoftCode, facts: GateFacts = {}): GateOutcome => ({
  status: "soft",
  code,
  facts,
});
const skip = (skipped: string, facts: GateFacts = {}): GateOutcome => ({
  status: "skipped",
  skipped,
  facts,
});

function venueGate({ day, request }: Context): GateOutcome {
  const facts = { channel: request.channel };
  return day.bookingOpen[request.channel] ? pass(facts) : stop("booking_off", facts);
}

function bookingWindow({ request, facts, snapshot }: Context): GateOutcome {
  if (request.channel === "phone") return skip("phone_channel");
  const window = facts.window;
  if (!window) return skip("not_supplied");
  const detail = {
    earliest: window.earliest.toISOString(),
    latestLocalDate: window.latestLocalDate,
  };
  if (request.start < window.earliest) return stop("too_soon", detail);
  const localDate = localDateTimeOf(request.start, snapshot.timezone).date;
  if (window.latestLocalDate !== null && localDate > window.latestLocalDate) {
    return stop("too_far", detail);
  }
  return pass(detail);
}

/** A venue closure that covers every service of the day closes the day, not a window of it. */
function wholeDayClosure(day: ResolvedDaySummary): ResolvedClosure | undefined {
  return day.closures.find(
    (b) =>
      b.targetKind === "venue" &&
      day.services.every((s) => b.from <= s.opensAt && s.closesAt <= b.to)
  );
}

function resolveDayGate({ day, kept }: Context): GateOutcome {
  const facts = { scheduleId: day.scheduleId, services: day.services.length };
  if (day.services.length === 0) return stop("closed", facts);
  const closure = kept ? undefined : wholeDayClosure(day);
  return closure ? stop("closed", { ...facts, ruleId: closure.ruleId }) : pass(facts);
}

function serviceFilter({ service, request, snapshot }: Context): GateOutcome {
  if (!service) return skip("no_service_at_time");
  const venueMax = snapshot.settings?.maxPartySize ?? null;
  const serviceMax = service.partyRange?.max ?? null;
  const maxPartySize =
    venueMax !== null && serviceMax !== null
      ? Math.min(venueMax, serviceMax)
      : (serviceMax ?? venueMax);
  const minPartySize = service.partyRange?.min ?? null;
  const facts: GateFacts = {
    venueServiceId: service.venueServiceId,
    serviceName: service.name,
    channel: request.channel,
    partySize: request.partySize,
    maxPartySize,
    ...(minPartySize !== null ? { minPartySize } : {}),
  };
  if (!service.bookingTypes.includes(request.channel)) return stop("channel_not_offered", facts);
  const overMax = maxPartySize !== null && request.partySize > maxPartySize;
  const underMin = minPartySize !== null && request.partySize < minPartySize;
  return overMax || underMin ? soft("party_size", facts) : pass(facts);
}

function seatingTimes({ service, request, minute, serviceDate, snapshot }: Context): GateOutcome {
  if (!service) return stop("outside_service", { minute });
  const gridChecked = request.channel === "online";
  const facts = {
    minute,
    opensAt: service.opensAt,
    lastSeatingAt: service.lastSeatingAt,
    closesAt: service.closesAt,
    gridChecked,
  };
  if (minute > service.lastSeatingAt) {
    // A soft limit is a hard stop for a guest (ADR-039); staff may book through it.
    return gridChecked ? stop("after_last_seating", facts) : soft("after_last_seating", facts);
  }
  if (!gridChecked) return pass(facts);
  // Online guests book only the exact instants the listing offers: a seating minute,
  // at second 0, and the first occurrence of a repeated fall-back hour.
  const offered = serviceDayInstant(serviceDate, minute, snapshot.timezone);
  const onGrid = isSeatingMinute(service, minute) && offered?.getTime() === request.start.getTime();
  return onGrid ? pass(facts) : stop("outside_service", facts);
}

function blocks({ day, kept, minute, plannedServiceId, request }: Context): GateOutcome {
  if (kept || plannedServiceId === undefined) return pass();
  const band = day.closures.find((b) =>
    closesSeating(b, minute, plannedServiceId, request.channel)
  );
  if (!band) return pass();
  const { ruleId, targetKind, from, to } = band;
  return stop("blocked", { ruleId, targetKind, from, to });
}

function guestAccess({ facts }: Context): GateOutcome {
  const guest = facts.guest;
  if (!guest) return skip("not_supplied");
  if (!guest.audienceAllowed) return stop("members_only", { ...guest });
  return guest.underCap ? pass({ ...guest }) : stop("guest_cap", { ...guest });
}

function capacity(context: Context): GateOutcome {
  const { snapshot, day, minute, request, now, service } = context;
  const sectionFact: GateFacts = request.sectionId ? { sectionId: request.sectionId } : {};
  const evaluation = evaluateSlotTables(snapshot, day, minute, request, now);
  if (evaluation.issue) {
    return stop("no_table", { tableIssue: evaluation.issue, ...sectionFact });
  }
  context.capacityTables = {
    tables: evaluation.tables,
    combinations: evaluation.combinations,
  };
  const refusal = pacingRefusal(
    request.start,
    request.partySize,
    snapshot.settings,
    snapshot.reservations,
    snapshot.holds,
    now,
    day.pacingCovers,
    service?.pacing
  );
  if (!refusal) return pass({ partySize: request.partySize, ...sectionFact });
  return soft("pacing", {
    partySize: request.partySize,
    ...sectionFact,
    pacingScope: refusal.scope,
    pacingLimit: refusal.limit,
    pacingWindowMinutes: refusal.windowMinutes,
    pacingCovers: refusal.covers,
  });
}

const RUN: Record<GateId, (context: Context) => GateOutcome> = {
  venue_gate: venueGate,
  booking_window: bookingWindow,
  resolve_day: resolveDayGate,
  service_filter: serviceFilter,
  seating_times: seatingTimes,
  blocks,
  guest_access: guestAccess,
  capacity,
};

function buildContext(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  now: Date,
  facts: PipelineFacts,
  resolveResolved: DayResolver,
  resolvePlanned: DayResolver
): Context {
  const local = localDateTimeOf(request.start, snapshot.timezone);
  const owner = owningServiceDayWith(snapshot.timezone, request.start, resolvePlanned, local);
  // No planned service covers the instant: judge it on its own calendar date.
  const serviceDate = owner?.serviceDate ?? local.date;
  const minute = owner?.minute ?? local.minute;
  const resolved = resolveResolved(serviceDate);
  const kept =
    owner !== undefined &&
    keptThroughClosureWith(
      snapshot.timezone,
      request,
      serviceDate,
      resolveResolved,
      resolvePlanned
    );
  const planned = kept ? resolvePlanned(serviceDate) : undefined;
  const day = planned
    ? { ...resolved, services: planned.services, bookingOpen: planned.bookingOpen }
    : resolved;
  const plannedServiceId = owner?.planned.venueServiceId;
  let service: ResolvedService | undefined;
  for (let i = 0; i < day.services.length; i += 1) {
    const s = day.services[i]!;
    if (s.venueServiceId === plannedServiceId && s.opensAt <= minute && minute < s.closesAt) {
      service = s;
      break;
    }
  }
  return {
    snapshot,
    request,
    now,
    facts,
    serviceDate,
    minute,
    day,
    kept,
    plannedServiceId,
    service,
  };
}

export interface SlotPipelineEvaluation {
  result: PipelineResult;
  tables: EngineTable[];
  combinations: ResolvedCombinationMatch[];
}

function evaluatePipelineWithTables(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  now: Date,
  facts: PipelineFacts,
  resolveResolved: DayResolver,
  resolvePlanned: DayResolver
): SlotPipelineEvaluation {
  const context = buildContext(snapshot, request, now, facts, resolveResolved, resolvePlanned);
  const steps: GateStep[] = new Array(GATES.length);
  const softLimits: SoftCode[] = [];
  let hardStop: GateStep | undefined;
  let firstSoft: (GateStep & { code: SoftCode }) | undefined;

  for (let i = 0; i < GATES.length; i += 1) {
    const gate = GATES[i]!;
    const outcome: GateOutcome = hardStop
      ? { status: "not_reached", facts: {} }
      : RUN[gate](context);
    const step: GateStep = { gate, index: i + 1, ...outcome };
    steps[i] = step;
    if (outcome.status === "stop") {
      hardStop = step;
    } else if (outcome.status === "soft") {
      const softStep = step as GateStep & { code: SoftCode };
      softLimits.push(softStep.code);
      if (!firstSoft) firstSoft = softStep;
    }
  }

  const tables = context.capacityTables?.tables ?? [];
  const combinations = context.capacityTables?.combinations ?? [];
  const base = {
    serviceDate: context.serviceDate,
    minute: context.minute,
    ...(context.service ? { venueServiceId: context.service.venueServiceId } : {}),
    ...(context.day.guestMessage ? { guestMessage: context.day.guestMessage } : {}),
    steps,
  };
  if (hardStop) {
    return {
      result: {
        ...base,
        outcome: "unavailable",
        softLimits,
        ...(hardStop.code ? { code: hardStop.code } : {}),
        stoppedAt: hardStop.index,
      },
      tables,
      combinations,
    };
  }
  if (!firstSoft) {
    return { result: { ...base, outcome: "available", softLimits }, tables, combinations };
  }
  const staffReason = request.channel === "phone" && (request.override?.reason.trim() ?? "") !== "";
  if (staffReason) {
    return {
      result: { ...base, outcome: "available", softLimits, overridden: softLimits },
      tables,
      combinations,
    };
  }
  return {
    result: {
      ...base,
      // A soft limit is a refusal for a guest; staff may book through it with a reason.
      outcome: request.channel === "phone" ? "needs_override" : "unavailable",
      softLimits,
      code: firstSoft.code,
      stoppedAt: firstSoft.index,
    },
    tables,
    combinations,
  };
}

function evaluatePipeline(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  now: Date,
  facts: PipelineFacts,
  resolveResolved: DayResolver,
  resolvePlanned: DayResolver
): PipelineResult {
  return evaluatePipelineWithTables(snapshot, request, now, facts, resolveResolved, resolvePlanned)
    .result;
}

/**
 * Snapshot-scoped pipeline helper for slot listing: shares the resolved-day
 * cache and returns Gate 8's free tables/combinations directly so `listSlots`
 * never recomputes them a second time.
 */
export function createSlotPipeline(snapshot: BookingSnapshot): {
  resolveDay: DayResolver;
  evaluate: (request: BookingRequest, now: Date, facts?: PipelineFacts) => SlotPipelineEvaluation;
} {
  const resolveRaw = createDayResolver(snapshot);
  const resolvedCache = new Map<ServiceDate, ResolvedDaySummary>();
  const resolveResolved: DayResolver = (d) => {
    let hit = resolvedCache.get(d);
    if (!hit) {
      hit = resolveRaw(d);
      resolvedCache.set(d, hit);
    }
    return hit;
  };
  const hasOverlayRules = snapshot.config.dateRules.some(
    (r) => r.kind === "closure" || r.kind === "tonight"
  );
  let resolvePlanned: DayResolver;
  if (!hasOverlayRules) {
    resolvePlanned = resolveResolved;
  } else {
    const plannedSnapshot: AvailabilitySnapshot = {
      ...snapshot,
      config: {
        ...snapshot.config,
        dateRules: snapshot.config.dateRules.filter(
          (r) => r.kind !== "closure" && r.kind !== "tonight"
        ),
      },
    };
    const plannedRaw = createDayResolver(plannedSnapshot);
    const plannedCache = new Map<ServiceDate, ResolvedDaySummary>();
    resolvePlanned = (d) => {
      let hit = plannedCache.get(d);
      if (!hit) {
        hit = plannedRaw(d);
        plannedCache.set(d, hit);
      }
      return hit;
    };
  }
  return {
    resolveDay: resolveResolved,
    evaluate: (request, now, facts = {}) =>
      evaluatePipelineWithTables(snapshot, request, now, facts, resolveResolved, resolvePlanned),
  };
}

/**
 * Returns a snapshot-scoped pipeline runner that caches per-service-day
 * resolved and planned summaries across many requests against the same
 * immutable snapshot (e.g. slot listing, day trace, stranding preview).
 * Cache lifetime is strictly the returned closure.
 */
export function createPipeline(
  snapshot: BookingSnapshot
): (request: BookingRequest, now: Date, facts?: PipelineFacts) => PipelineResult {
  const { evaluate } = createSlotPipeline(snapshot);
  return (request, now, facts = {}) => evaluate(request, now, facts).result;
}

/** Run one request through the eight gates. Pure: no database, framework or clock. */
export function runPipeline(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  now: Date,
  facts: PipelineFacts = {}
): PipelineResult {
  let plannedSnapshot: AvailabilitySnapshot | undefined;
  let lastResolvedDate: ServiceDate | undefined;
  let lastResolvedDay: ResolvedDaySummary | undefined;
  let lastPlannedDate: ServiceDate | undefined;
  let lastPlannedDay: ResolvedDaySummary | undefined;
  const resolveResolved: DayResolver = (d) => {
    if (d === lastResolvedDate && lastResolvedDay) return lastResolvedDay;
    const day = resolveDaySummary(snapshot, d);
    lastResolvedDate = d;
    lastResolvedDay = day;
    return day;
  };
  const resolvePlanned: DayResolver = (d) => {
    if (d === lastPlannedDate && lastPlannedDay) return lastPlannedDay;
    plannedSnapshot ??= {
      ...snapshot,
      config: {
        ...snapshot.config,
        dateRules: snapshot.config.dateRules.filter(
          (r) => r.kind !== "closure" && r.kind !== "tonight"
        ),
      },
    };
    const day = resolveDaySummary(plannedSnapshot, d);
    lastPlannedDate = d;
    lastPlannedDay = day;
    return day;
  };
  return evaluatePipeline(snapshot, request, now, facts, resolveResolved, resolvePlanned);
}
