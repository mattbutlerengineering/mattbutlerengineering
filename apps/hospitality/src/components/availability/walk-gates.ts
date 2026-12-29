import type { TFunction } from "i18next";
import type { WalkResult, WalkStep } from "@mbe/types";
import type { VenueFormat } from "../../hooks/useVenueFormat.js";
import { availabilityPath } from "./availability-address.js";
import { closureEndText, minuteText } from "./closure-band.js";
import type { ExplainDestination } from "./explain-day.js";

/**
 * The Gate Walkthrough's words and links (ADR-043): which gate the page opens on, what each gate's
 * panel lists, and the screen that edits the setting that decided it. The server hands over gate
 * ids, reason codes and per-gate facts; the sentences are built here from catalog keys.
 */

type Code = NonNullable<WalkStep["code"]>;

/** The screen that edits what each gate reads; a code that names another screen overrides it. */
const GATE_DESTINATION: Readonly<Record<WalkStep["gate"], ExplainDestination | null>> = {
  venue_gate: "closures",
  booking_window: "bookingRules",
  resolve_day: "calendar",
  service_filter: "regularHours",
  seating_times: "regularHours",
  blocks: "closures",
  guest_access: null,
  capacity: "floorPlan",
};

const CODE_DESTINATION: Readonly<Partial<Record<Code, ExplainDestination | null>>> = {
  party_size: "bookingRules",
  pacing: "bookingRules",
  // No screen edits who may book or the per-guest cap yet.
  members_only: null,
  guest_cap: null,
};

/** The screen that edits the setting behind a gate, or `null` when none does yet. */
export function walkDestination(step: WalkStep): ExplainDestination | null {
  // A smallest party is a rule of one service, so it is edited with that service's hours.
  const { partySize, minPartySize } = step.facts;
  if (step.code === "party_size" && Number(partySize) < Number(minPartySize ?? 0)) {
    return "regularHours";
  }
  if (step.code && step.code in CODE_DESTINATION) return CODE_DESTINATION[step.code] ?? null;
  // A day with a venue closure on it is edited at Closures, a day with no service in Hours.
  if (step.gate === "resolve_day" && step.facts.ruleId) return "closures";
  if (step.gate === "resolve_day" && step.status === "stop") return "regularHours";
  return GATE_DESTINATION[step.gate];
}

/** Where the destination screen is aimed at this request. */
export function walkDestinationPath(
  destination: ExplainDestination,
  _result: WalkResult,
  _step: WalkStep
): string {
  switch (destination) {
    case "closures":
      return availabilityPath({ view: "blocks" });
    case "regularHours":
      return availabilityPath({ view: "schedules" });
    case "bookingRules":
      return availabilityPath({ view: "bookingRules" });
    case "calendar":
      return availabilityPath({ view: "exceptions" });
    case "floorPlan":
      return availabilityPath({ view: "floorPlans" });
  }
}

/**
 * The index (0-based) of the step the page opens on: the gate that decided a refusal or raised the
 * first soft limit, else the last gate, where an available request is settled.
 */
export function openingStepIndex(result: WalkResult): number {
  const last = Math.max(result.steps.length - 1, 0);
  return result.stoppedAt === undefined ? last : Math.min(Math.max(result.stoppedAt - 1, 0), last);
}

/** The arrow-key, Home and End moves over `count` steps; `null` for any other key. */
export function steppedIndex(key: string, current: number, count: number): number | null {
  const last = count - 1;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return Math.min(current + 1, last);
    case "ArrowLeft":
    case "ArrowUp":
      return Math.max(current - 1, 0);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

type FactKind = "text" | "number" | "minute" | "closeMinute" | "instant" | "date" | "bool" | "enum";

/** The facts a panel lists, in the order shown. Identifiers (rule, schedule, service ids) are not listed. */
const FACTS: Readonly<Record<string, FactKind>> = {
  channel: "enum",
  earliest: "instant",
  latestLocalDate: "date",
  services: "number",
  serviceName: "text",
  partySize: "number",
  minPartySize: "number",
  maxPartySize: "number",
  minute: "minute",
  opensAt: "minute",
  lastSeatingAt: "minute",
  closesAt: "minute",
  gridChecked: "bool",
  targetKind: "enum",
  from: "minute",
  to: "closeMinute",
  audienceAllowed: "bool",
  underCap: "bool",
  tableIssue: "enum",
  pacingScope: "enum",
  pacingLimit: "number",
  pacingCovers: "number",
  pacingWindowMinutes: "number",
};

/**
 * A catalog lookup whose key is built from a value the server sends (a fact name or an enum
 * value), so the typed key union cannot see it. A value the catalog lacks reads as itself.
 */
function looseT(t: TFunction, key: string, options?: Record<string, unknown>): string {
  return (t as unknown as (k: string, o?: Record<string, unknown>) => string)(key, options);
}

export interface FactLine {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

function factValue(
  key: string,
  kind: FactKind,
  raw: string | number | boolean | null,
  t: TFunction,
  format: VenueFormat
): string {
  if (raw === null) return t("availabilityWalk.fact.none");
  if (kind === "bool") return t(raw ? "availabilityWalk.fact.yes" : "availabilityWalk.fact.no");
  if (kind === "enum") {
    return looseT(t, `availabilityWalk.value.${key}.${String(raw)}`, { defaultValue: String(raw) });
  }
  if (kind === "minute" && typeof raw === "number") return minuteText(raw, t, format);
  if (kind === "closeMinute" && typeof raw === "number") return closureEndText(raw, t, format);
  if (kind === "instant" && typeof raw === "string") {
    return format.formatInstant(raw, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
  if (kind === "date" && typeof raw === "string") {
    return format.formatCalendarDate(raw, { month: "long", day: "numeric" });
  }
  return String(raw);
}

/** What the gate checked and the setting that decided it, as label and value lines. */
export function factLines(step: WalkStep, t: TFunction, format: VenueFormat): readonly FactLine[] {
  return Object.entries(FACTS).flatMap(([key, kind]) =>
    key in step.facts
      ? [
          {
            key,
            label: looseT(t, `availabilityWalk.fact.${key}`),
            value: factValue(key, kind, step.facts[key] ?? null, t, format),
          },
        ]
      : []
  );
}

/** One sentence for the whole walk: the outcome and, for a refusal, the gate and the reason. */
export function walkSummaryText(result: WalkResult, timeText: string, t: TFunction): string {
  const request = { time: timeText, partySize: result.request.partySize };
  if (result.outcome === "available") return t("availabilityWalk.summary.available", request);
  const gate = result.steps[(result.stoppedAt ?? 1) - 1]?.gate;
  const values = {
    ...request,
    gate: gate ? t(`availabilityWalk.gate.${gate}.name`) : "",
    reason: result.code ? t(`availabilityWalk.code.${result.code}`) : "",
  };
  return result.outcome === "needs_override"
    ? t("availabilityWalk.summary.needsOverride", values)
    : t("availabilityWalk.summary.unavailable", values);
}
