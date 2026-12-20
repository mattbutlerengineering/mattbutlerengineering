import type { AvailabilityConfig, DateRule, ScheduleAssignment } from "@mbe/types";
import { weekdayIndexOf } from "./civil-date.js";
import {
  WHOLE_DAY,
  activeRules,
  hoursEffect,
  ofKind,
  seriesLabel,
  targetLabel,
  tonightEffect,
  windowEffect,
  type RuleOf,
} from "./date-rules.js";
import { hoursOf, seriesOf, targetOf, tonightOf, type LayerDetail } from "./layer-detail.js";
import { liveServices, servicesOn } from "./service-days.js";
import type { ResolvedService, ServiceDate } from "./types.js";

/**
 * Resolves the layer stack for one service day (ADR-030), bottom-up:
 * schedule assignment → use_schedule → special_hours → skips → closures →
 * Tonight. A service belongs to the service day it opens on, so a service
 * that runs past midnight is part of its start day and never of the next
 * calendar date (ADR-029).
 */

/** Everything the engine needs, loaded once and computed against many times. */
export interface AvailabilitySnapshot {
  /** IANA zone of the venue. */
  timezone: string;
  config: AvailabilityConfig;
}

/** A closed band of the service day, in minutes; a whole-day closure is 0–2880. */
export interface ResolvedClosure {
  ruleId: string;
  targetKind: DateRule["targetKind"];
  venueServiceId?: string;
  tableIds?: string[];
  /** The section a section closure names (ADR-032); `tableIds` is its live membership. */
  sectionId?: string;
  bookingTypes?: NonNullable<DateRule["bookingTypes"]>;
  from: number;
  to: number;
}

export type BookingOpen = Record<"online" | "phone" | "waitlist", boolean>;

export type LayerKind = "schedule" | DateRule["kind"];

/** One entry of "Why this day". */
export interface Layer extends LayerDetail {
  kind: LayerKind;
  /** The assignment or date rule row. */
  id: string;
  label: string;
  effect: string;
  /** The day as it would resolve with this row removed. */
  removalResult: ResolvedDaySummary;
}

export interface ResolvedDaySummary {
  serviceDate: ServiceDate;
  /** The schedule in force; `null` when no assignment covers the date. */
  scheduleId: string | null;
  /** In opening order. */
  services: ResolvedService[];
  closures: ResolvedClosure[];
  bookingOpen: BookingOpen;
  /** Tonight's lowered pacing, in covers per seating interval. */
  pacingCovers?: number;
  guestMessage?: string;
}

export interface ResolvedDay extends ResolvedDaySummary {
  /** Contributing layers, bottom-up. */
  explanation: Layer[];
}

type PendingLayer = Omit<Layer, "removalResult">;

interface Resolution {
  day: ResolvedDaySummary;
  layers: PendingLayer[];
}

const ALL_OPEN: BookingOpen = { online: true, phone: true, waitlist: true };

function closureOf(rule: DateRule, band: { from: number; to: number }): ResolvedClosure {
  return {
    ruleId: rule.id,
    targetKind: rule.targetKind,
    ...(rule.targetKind === "service" && rule.venueServiceId
      ? { venueServiceId: rule.venueServiceId }
      : {}),
    ...(rule.targetKind === "tables" && rule.tableIds ? { tableIds: rule.tableIds } : {}),
    ...(rule.targetKind === "tables" && rule.sectionId ? { sectionId: rule.sectionId } : {}),
    ...(rule.targetKind === "booking" && rule.bookingTypes
      ? { bookingTypes: rule.bookingTypes }
      : {}),
    from: band.from,
    to: band.to,
  };
}

function closeBookingTypes(open: BookingOpen, rule: DateRule): BookingOpen {
  const closed = rule.bookingTypes ?? [];
  return {
    online: open.online && !closed.includes("online"),
    phone: open.phone && !closed.includes("phone"),
    waitlist: open.waitlist && !closed.includes("waitlist"),
  };
}

/** A whole-day closure takes services or booking types away; a windowed one only records its band. */
function applyClosure(day: ResolvedDaySummary, rule: RuleOf<"closure">): ResolvedDaySummary {
  const closures = [...day.closures, closureOf(rule, rule.window ?? WHOLE_DAY)];
  if (rule.window) return { ...day, closures };
  switch (rule.targetKind) {
    case "venue":
      return { ...day, closures, services: [] };
    case "service":
      return {
        ...day,
        closures,
        services: day.services.filter((s) => s.venueServiceId !== rule.venueServiceId),
      };
    case "booking":
      return { ...day, closures, bookingOpen: closeBookingTypes(day.bookingOpen, rule) };
    case "tables":
      return { ...day, closures };
  }
}

function closeEarly(service: ResolvedService, closeAt: number): ResolvedService[] {
  if (service.opensAt >= closeAt) return [];
  return [
    {
      ...service,
      lastSeatingAt: Math.min(service.lastSeatingAt, closeAt),
      closesAt: Math.min(service.closesAt, closeAt),
    },
  ];
}

function applyTonight(day: ResolvedDaySummary, rule: RuleOf<"tonight">): ResolvedDaySummary {
  const { payload } = rule;
  if ("closeAt" in payload) {
    // Closing early is about services: a venue rule closes them all, a service
    // rule closes its own, and booking or table targets have no hours to cut.
    if (rule.targetKind !== "venue" && rule.targetKind !== "service") return day;
    const targeted = (s: ResolvedService) =>
      rule.targetKind === "venue" || s.venueServiceId === rule.venueServiceId;
    return {
      ...day,
      services: day.services.flatMap((s) => (targeted(s) ? closeEarly(s, payload.closeAt) : [s])),
    };
  }
  if ("stop" in payload) {
    const closures = [...day.closures, closureOf(rule, payload.stop)];
    // A whole-day booking stop (Pause online) turns those channels off; a windowed one only records its band.
    const wholeDay = payload.stop.from === 0 && payload.stop.to >= WHOLE_DAY.to;
    return rule.targetKind === "booking" && wholeDay
      ? { ...day, closures, bookingOpen: closeBookingTypes(day.bookingOpen, rule) }
      : { ...day, closures };
  }
  return {
    ...day,
    pacingCovers: Math.min(day.pacingCovers ?? Infinity, payload.pacing.covers),
  };
}

function withMessage(day: ResolvedDaySummary, rule: DateRule): ResolvedDaySummary {
  return rule.guestMessage ? { ...day, guestMessage: rule.guestMessage } : day;
}

interface IndexedConfigV1 {
  schedules: Map<string, AvailabilityConfig["schedules"][number]>;
  venueServices: Map<string, AvailabilityConfig["venueServices"][number]>;
  liveAssignments: ScheduleAssignment[];
  servicesByScheduleAndWeekday: Map<string, ResolvedService[]>;
  dateRules: AvailabilityConfig["dateRules"];
}

function indexConfigV1(config: AvailabilityConfig): IndexedConfigV1 {
  const schedules = new Map(config.schedules.map((s) => [s.id, s]));
  const venueServices = new Map(
    config.venueServices.filter((v) => !v.archivedAt).map((v) => [v.id, v])
  );
  const liveAssignments = config.assignments.filter(
    (a) => schedules.get(a.scheduleId)?.archivedAt == null
  );
  const rowsBySchedule = new Map<string, AvailabilityConfig["scheduleServices"]>();
  for (const row of config.scheduleServices) {
    const list = rowsBySchedule.get(row.scheduleId);
    if (list) list.push(row);
    else rowsBySchedule.set(row.scheduleId, [row]);
  }
  const servicesByScheduleAndWeekday = new Map<string, ResolvedService[]>();
  for (const [scheduleId, rows] of rowsBySchedule.entries()) {
    for (let wd = 0; wd < 7; wd += 1) {
      servicesByScheduleAndWeekday.set(`${scheduleId}:${wd}`, servicesOn(rows, venueServices, wd));
    }
  }
  return {
    schedules,
    venueServices,
    liveAssignments,
    servicesByScheduleAndWeekday,
    dateRules: config.dateRules,
  };
}

function assignmentForIndexed(
  liveAssignments: readonly ScheduleAssignment[],
  serviceDate: ServiceDate,
  weekday: number
): ScheduleAssignment | null {
  let best: ScheduleAssignment | null = null;
  for (let i = 0; i < liveAssignments.length; i += 1) {
    const a = liveAssignments[i]!;
    if (
      a.weekdays.includes(weekday) &&
      (a.startsOn == null || a.startsOn <= serviceDate) &&
      (a.endsOn == null || serviceDate <= a.endsOn) &&
      (best === null || a.precedence > best.precedence)
    ) {
      best = a;
    }
  }
  return best;
}

function resolveDayIndexed(indexed: IndexedConfigV1, serviceDate: ServiceDate) {
  const rules = activeRules(indexed.dateRules, serviceDate);
  const weekday = weekdayIndexOf(serviceDate);
  const servicesOf = (scheduleId: string | null): ResolvedService[] => {
    if (scheduleId == null) return [];
    return indexed.servicesByScheduleAndWeekday.get(`${scheduleId}:${weekday}`) ?? [];
  };

  const assignment = assignmentForIndexed(indexed.liveAssignments, serviceDate, weekday);
  let useSchedule: RuleOf<"use_schedule"> | undefined;
  let special: RuleOf<"special_hours"> | undefined;
  const closures: RuleOf<"closure">[] = [];
  const tonights: RuleOf<"tonight">[] = [];
  for (let i = 0; i < rules.length; i += 1) {
    const r = rules[i]!;
    if (r.kind === "use_schedule") {
      if (indexed.schedules.get(r.useScheduleId)?.archivedAt == null) useSchedule = r;
    } else if (r.kind === "special_hours") {
      special = r;
    } else if (r.kind === "closure") {
      closures.push(r);
    } else if (r.kind === "tonight") {
      tonights.push(r);
    }
  }
  const scheduleId = useSchedule?.useScheduleId ?? assignment?.scheduleId ?? null;
  const services = special
    ? liveServices(special.payload.services, indexed.venueServices)
    : servicesOf(scheduleId);

  const base: ResolvedDaySummary = {
    serviceDate,
    scheduleId,
    services,
    closures: [],
    bookingOpen: ALL_OPEN,
  };
  let day = special ? withMessage(base, special) : base;
  for (let i = 0; i < closures.length; i += 1) {
    const rule = closures[i]!;
    day = withMessage(applyClosure(day, rule), rule);
  }
  for (let i = 0; i < tonights.length; i += 1) {
    const rule = tonights[i]!;
    day = withMessage(applyTonight(day, rule), rule);
  }

  return {
    day,
    schedules: indexed.schedules,
    venueServices: indexed.venueServices,
    rules,
    servicesOf,
    assignment,
    useSchedule,
    special,
    services,
    closures,
    tonights,
  };
}

function resolveDayCore(config: AvailabilityConfig, serviceDate: ServiceDate) {
  return resolveDayIndexed(indexConfigV1(config), serviceDate);
}

function resolveLayers(config: AvailabilityConfig, serviceDate: ServiceDate): Resolution {
  const {
    day,
    schedules,
    venueServices,
    rules,
    servicesOf,
    assignment,
    useSchedule,
    special,
    services,
    closures,
    tonights,
  } = resolveDayCore(config, serviceDate);

  const serviceName = (rule: DateRule) =>
    rule.venueServiceId ? venueServices.get(rule.venueServiceId)?.name : undefined;
  const skippedLabel = (skip: DateRule) => {
    const series = config.dateRules.find((r) => r.id === skip.seriesId);
    return series ? `Skipped from: ${seriesLabel(series, serviceName(series))}` : "Skipped date";
  };
  const skippedFromOf = (skip: DateRule): Pick<LayerDetail, "skippedFrom"> => {
    const series = config.dateRules.find((r) => r.id === skip.seriesId);
    return series ? { skippedFrom: seriesOf(series, serviceName(series)) } : {};
  };
  const scheduleName = (id: string) => schedules.get(id)?.name ?? "Schedule";
  const scheduleDetail = (id: string) => {
    const inForce = servicesOf(id);
    return {
      effect: hoursEffect(inForce),
      scheduleName: scheduleName(id),
      hours: hoursOf(inForce),
    };
  };

  const layers: PendingLayer[] = [
    ...(assignment
      ? [
          {
            kind: "schedule" as const,
            id: assignment.id,
            label: scheduleName(assignment.scheduleId),
            ...scheduleDetail(assignment.scheduleId),
            ...(schedules.get(assignment.scheduleId)?.isRegular
              ? { regularWeek: true as const }
              : {}),
          },
        ]
      : []),
    ...(useSchedule
      ? [
          {
            kind: "use_schedule" as const,
            id: useSchedule.id,
            label: `Use ${scheduleName(useSchedule.useScheduleId)}`,
            ...scheduleDetail(useSchedule.useScheduleId),
          },
        ]
      : []),
    ...(special
      ? [
          {
            kind: "special_hours" as const,
            id: special.id,
            label: "Special hours",
            effect: hoursEffect(services),
            hours: hoursOf(services),
          },
        ]
      : []),
    ...ofKind(rules, "skip").map((r) => ({
      kind: "skip" as const,
      id: r.id,
      label: skippedLabel(r),
      effect: "Bookable as usual",
      ...skippedFromOf(r),
    })),
    ...closures.map((r) => ({
      kind: "closure" as const,
      id: r.id,
      label: targetLabel(r, serviceName(r)),
      effect: windowEffect(r),
      target: targetOf(r, serviceName(r)),
      ...(r.window ? { window: { from: r.window.from, to: r.window.to } } : {}),
    })),
    ...tonights.map((r) => ({
      kind: "tonight" as const,
      id: r.id,
      label: "Tonight",
      effect: tonightEffect(r),
      tonight: tonightOf(r.payload),
    })),
  ];

  return { day, layers };
}

function withoutRow(config: AvailabilityConfig, id: string): AvailabilityConfig {
  return {
    ...config,
    assignments: config.assignments.filter((a) => a.id !== id),
    dateRules: config.dateRules.filter((r) => r.id !== id),
  };
}

/** Pre-indexed resolver for fast multi-day scans (counterpart to `createDayResolverV2`). */
export function createDayResolver(
  snapshot: AvailabilitySnapshot
): (serviceDate: ServiceDate) => ResolvedDaySummary {
  const indexed = indexConfigV1(snapshot.config);
  return (serviceDate) => resolveDayIndexed(indexed, serviceDate).day;
}

/**
 * Fast summary-only resolution for callers that never inspect `explanation`
 * (slot listing, judging, pipeline gates, current-service-date). Skips layer
 * label formatting and per-layer `removalResult` re-resolutions.
 */
export function resolveDaySummary(
  snapshot: AvailabilitySnapshot,
  serviceDate: ServiceDate
): ResolvedDaySummary {
  return resolveDayCore(snapshot.config, serviceDate).day;
}

export function resolveDay(snapshot: AvailabilitySnapshot, serviceDate: ServiceDate): ResolvedDay {
  const { config } = snapshot;
  const { day, layers } = resolveLayers(config, serviceDate);
  return {
    ...day,
    explanation: layers.map((layer) => ({
      ...layer,
      removalResult: resolveDayCore(withoutRow(config, layer.id), serviceDate).day,
    })),
  };
}
