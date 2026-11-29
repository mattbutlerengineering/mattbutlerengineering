/** Pure geometry for the Passage scene (#10475): where the party token stops. */

export const GATE_COUNT = 8;
/** Hard ceiling for any one step's motion. */
export const MAX_TRAVEL_MS = 560;
/** Distance between neighbouring doorways, in scene units. */
export const DOOR_SPACING = 1.2;
/** Side lane offset (towards the viewer) for a refused party. */
export const REFUSAL_OFFSET = 1.1;

export type PassageLane = "main" | "refusal" | "booking";
export type PassageOutcome = "booked" | "refused";

export interface PassageStep {
  /** 1..8 for a gate; GATE_COUNT + 1 is the booking path past gate 8. */
  readonly gate: number;
  readonly outcome: PassageOutcome;
  /** Gate that refused the party; defaults to the shown gate for a refusal. */
  readonly refusedAt?: number;
}

export interface TokenTarget {
  readonly x: number;
  readonly z: number;
  readonly lane: PassageLane;
}

/** X position of the doorway for gate `gate` (1-based), centred on zero. */
export function doorX(gate: number): number {
  return (gate - (GATE_COUNT + 1) / 2) * DOOR_SPACING;
}

export function tokenTarget(step: PassageStep): TokenTarget {
  const gate = Math.min(Math.max(Math.round(step.gate), 1), GATE_COUNT + 1);
  if (gate > GATE_COUNT) {
    return { x: doorX(GATE_COUNT) + DOOR_SPACING, z: 0, lane: "booking" };
  }
  const refusedAt = step.outcome === "refused" ? (step.refusedAt ?? gate) : undefined;
  const refused = refusedAt !== undefined && gate >= refusedAt;
  return refused
    ? { x: doorX(gate), z: REFUSAL_OFFSET, lane: "refusal" }
    : { x: doorX(gate), z: 0, lane: "main" };
}

/** Motion only on a step change; reduced motion cuts straight to the gate. */
export function travelMs({
  reducedMotion,
  distance,
}: {
  reducedMotion: boolean;
  distance: number;
}): number {
  if (reducedMotion || distance <= 0) return 0;
  return Math.min(MAX_TRAVEL_MS, 160 + distance * 120);
}
