import { z } from "zod";

/** Pre-service nudge signals, in priority order: the cap keeps the first three that fire (#12054). */
export const NUDGE_SIGNALS = ["overbooking", "vip_arrivals", "eighty_sixed_items"] as const;

/** Most nudges one venue sees for one service. */
export const MAX_NUDGES_PER_SERVICE = 3;

/** Consecutive services a signal may be dismissed before it stops showing. */
export const NUDGE_SUPPRESS_AFTER = 3;

export const NudgeSignalSchema = z.enum(NUDGE_SIGNALS);

/** 1-tap primary CTA kinds attached to each pre-service nudge (#12944). */
export const NUDGE_ACTION_KINDS = [
  "pause_online_booking",
  "view_vip_arrivals",
  "open_menu_items",
] as const;

export const NudgeActionKindSchema = z.enum(NUDGE_ACTION_KINDS);

export const PreServiceNudgeActionSchema = z.object({
  kind: NudgeActionKindSchema,
  path: z.string().min(1).max(200),
});

const VenueIdSchema = z.string().min(1).max(64);
/** `<service date>:<venue service id>`: names one service on one night. */
const ServiceKeySchema = z.string().min(1).max(128);

/** One heads-up. `count` is covers over the cap, VIP guests or 86'd items; no guest data. */
export const PreServiceNudgeSchema = z.object({
  signal: NudgeSignalSchema,
  serviceKey: ServiceKeySchema,
  count: z.number().int().min(1),
  action: PreServiceNudgeActionSchema.optional(),
});

/** `serviceKey` is null when no service is upcoming (closed, or already in service). */
export const PreServiceNudgesResponseSchema = z.object({
  serviceKey: ServiceKeySchema.nullable(),
  nudges: z.array(PreServiceNudgeSchema).max(MAX_NUDGES_PER_SERVICE),
  suppressedSignals: z.array(NudgeSignalSchema),
});

export const PreServiceNudgeDismissRequestSchema = z.object({
  venueId: VenueIdSchema,
  signal: NudgeSignalSchema,
  serviceKey: ServiceKeySchema,
});

export const PreServiceNudgeReenableRequestSchema = z.object({
  venueId: VenueIdSchema,
  signal: NudgeSignalSchema,
});

export type NudgeSignal = z.infer<typeof NudgeSignalSchema>;
export type NudgeActionKind = z.infer<typeof NudgeActionKindSchema>;
export type PreServiceNudgeAction = z.infer<typeof PreServiceNudgeActionSchema>;
export type PreServiceNudge = z.infer<typeof PreServiceNudgeSchema>;
export type PreServiceNudgesResponse = z.infer<typeof PreServiceNudgesResponseSchema>;
export type PreServiceNudgeDismissRequest = z.infer<typeof PreServiceNudgeDismissRequestSchema>;
export type PreServiceNudgeReenableRequest = z.infer<typeof PreServiceNudgeReenableRequestSchema>;
