import { z } from "zod";
import { ServiceDateSchema } from "./availability-config.js";
import { TRACE_PARTY_MAX } from "./availability-config-api.js";

/**
 * One request walked through the availability pipeline (ADR-037): the eight gates
 * in order, the one reason code of a refusal, and a step record per gate.
 * The gate and code lists mirror `@mbe/availability`'s; the service's route test pins them equal.
 */

export const WALK_GATES = [
  "venue_gate",
  "booking_window",
  "resolve_day",
  "service_filter",
  "seating_times",
  "blocks",
  "guest_access",
  "capacity",
] as const;

export const WALK_REASON_CODES = [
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

const WalkChannelSchema = z.enum(["online", "phone"]);
const WalkReasonCodeSchema = z.enum(WALK_REASON_CODES);

/** Latest start hour a time may name: a service that runs past midnight belongs to the day it opens on. */
const WALK_TIME_MAX_HOUR = 29;

/** `GET …/availability/walk`: the one request to walk. `time` is venue-local `HH:mm` on the service `date`. */
export const WalkQuerySchema = z.object({
  date: ServiceDateSchema,
  time: z
    .string()
    .regex(/^\d{1,2}:\d{2}$/, "time must be HH:mm")
    .refine((t) => {
      const [hours = 0, minutes = 0] = t.split(":").map(Number);
      return hours <= WALK_TIME_MAX_HOUR && minutes <= 59;
    }, "time is not a clock time"),
  partySize: z.coerce.number().int().min(1).max(TRACE_PARTY_MAX),
  channel: WalkChannelSchema.default("online"),
});

export const WalkStepSchema = z.object({
  gate: z.enum(WALK_GATES),
  /** 1 to 8, the gate's place in the pipeline. */
  index: z.number().int().min(1).max(WALK_GATES.length),
  status: z.enum(["pass", "stop", "soft", "skipped", "not_reached"]),
  code: WalkReasonCodeSchema.optional(),
  /** Why the gate did not run: `phone_channel`, `not_supplied` or `no_service_at_time`. */
  skipped: z.string().optional(),
  /** What the gate checked and the venue setting that decided it. */
  facts: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});

export const WalkResultSchema = z.object({
  request: z.object({
    date: ServiceDateSchema,
    time: z.string(),
    partySize: z.number().int(),
    channel: WalkChannelSchema,
  }),
  outcome: z.enum(["available", "unavailable", "needs_override"]),
  /** The one reason for a refusal, or the first soft limit awaiting an override. */
  code: WalkReasonCodeSchema.optional(),
  /** The gate (1 to 8) that decided a refusal or raised the first soft limit. */
  stoppedAt: z.number().int().optional(),
  softLimits: z.array(WalkReasonCodeSchema),
  serviceDate: ServiceDateSchema,
  /** Minutes past the service day's midnight; may exceed 1440. */
  minute: z.number().int(),
  venueServiceId: z.string().optional(),
  guestMessage: z.string().optional(),
  steps: z.array(WalkStepSchema),
});

export type WalkQuery = z.infer<typeof WalkQuerySchema>;
export type WalkStep = z.infer<typeof WalkStepSchema>;
export type WalkResult = z.infer<typeof WalkResultSchema>;
