/**
 * The vocabulary of the availability pipeline (ADR-037): eight gates in the
 * order they run, and the one reason code a refusal carries.
 */

export const GATES = [
  "venue_gate",
  "booking_window",
  "resolve_day",
  "service_filter",
  "seating_times",
  "blocks",
  "guest_access",
  "capacity",
] as const;

export type GateId = (typeof GATES)[number];

export const REASON_CODES = [
  "booking_off",
  "not_released",
  "too_soon",
  "too_far",
  "closed",
  "channel_not_offered",
  "party_size",
  "outside_service",
  "after_last_seating",
  "blocked",
  "members_only",
  "guest_cap",
  "no_table",
  "pacing",
] as const;

export type ReasonCode = (typeof REASON_CODES)[number];

/** The three limits staff may override with a reason (ADR-039). Every other code is hard. */
export const SOFT_CODES = ["party_size", "after_last_seating", "pacing"] as const;

export type SoftCode = (typeof SOFT_CODES)[number];
