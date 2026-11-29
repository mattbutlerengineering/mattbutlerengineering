import type { WalkResult, WalkStep } from "@mbe/types";

/** The eight gates in pipeline order, for the walkthrough's tests. */
const GATES = [
  "venue_gate",
  "booking_window",
  "resolve_day",
  "service_filter",
  "seating_times",
  "blocks",
  "guest_access",
  "capacity",
] as const;

type StepRest = Partial<Omit<WalkStep, "gate" | "index">>;

/** Eight steps, every one passed unless `rest` names it. `facts` of a step are its own. */
export function walkSteps(
  rest: Partial<Record<(typeof GATES)[number], StepRest>> = {}
): WalkStep[] {
  return GATES.map((gate, i) => ({
    gate,
    index: i + 1,
    status: "pass" as const,
    facts: {},
    ...rest[gate],
  }));
}

const REQUEST = { date: "2026-12-04", time: "19:00", partySize: 2, channel: "online" as const };

/** 7:00 PM stopped at the Blocks gate by a table closure; later gates not reached. */
export const BLOCKED_WALK: WalkResult = {
  request: REQUEST,
  outcome: "unavailable",
  code: "blocked",
  stoppedAt: 6,
  softLimits: [],
  serviceDate: "2026-12-04",
  minute: 1140,
  venueServiceId: "svc-dinner",
  steps: walkSteps({
    venue_gate: { facts: { channel: "online" } },
    service_filter: {
      facts: {
        venueServiceId: "svc-dinner",
        serviceName: "Dinner",
        channel: "online",
        partySize: 2,
        maxPartySize: 8,
      },
    },
    seating_times: {
      facts: {
        minute: 1140,
        opensAt: 1020,
        lastSeatingAt: 1320,
        closesAt: 1380,
        gridChecked: true,
      },
    },
    blocks: {
      status: "stop",
      code: "blocked",
      facts: { ruleId: "rule-1", targetKind: "tables", from: 1080, to: 1200 },
    },
    guest_access: { status: "not_reached" },
    capacity: { status: "not_reached" },
  }),
};

/** Bookable: every gate passed, the guest gate skipped because the walk names no guest. */
export const AVAILABLE_WALK: WalkResult = {
  request: REQUEST,
  outcome: "available",
  softLimits: [],
  serviceDate: "2026-12-04",
  minute: 1140,
  venueServiceId: "svc-dinner",
  steps: walkSteps({ guest_access: { status: "skipped", skipped: "not_supplied" } }),
};

/** A pacing limit reached at the last gate: a soft limit awaiting a staff override. */
export const PACING_WALK: WalkResult = {
  request: REQUEST,
  outcome: "needs_override",
  code: "pacing",
  stoppedAt: 8,
  softLimits: ["pacing"],
  serviceDate: "2026-12-04",
  minute: 1140,
  steps: walkSteps({
    capacity: {
      status: "soft",
      code: "pacing",
      facts: {
        partySize: 2,
        pacingScope: "venue",
        pacingLimit: 3,
        pacingWindowMinutes: 15,
        pacingCovers: 3,
      },
    },
  }),
};
