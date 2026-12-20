import { z } from "zod";
import { ServiceDateSchema, VenueServiceSchema } from "./availability-config.js";
import {
  AvailabilityConfigSourceSchema,
  ClosureDecisionSchema,
  MAX_CLOSURE_BATCH,
  PREVIEW_PARTY_DEFAULT,
  PREVIEW_PARTY_MAX,
  PreviewCompareWithSchema,
  PreviewScopeSchema,
} from "./availability-config-api.js";
import {
  AvailabilityBlockSchema,
  AvailabilityConfigV2Schema,
  DateExceptionSchema,
  WeeklyScheduleSchema,
  WeeklyScheduleServiceSchema,
} from "./availability-config-v2.js";

/**
 * Wire contract for ADR-041 V2 availability config & closure endpoints (Stage 4, #12838).
 *
 * Mounted alongside V1 endpoints under the availability v2 sub-prefix so existing
 * browser bundles and agent pods keep working during rolling deploy until Stages 5 & 6 cut over.
 */

const IdListSchema = z.array(z.string().min(1));

export const AvailabilityConfigV2ChangesSchema = z.object({
  upsert: z
    .object({
      venueServices: z.array(VenueServiceSchema).optional(),
      weeklySchedules: z.array(WeeklyScheduleSchema).optional(),
      weeklyScheduleServices: z.array(WeeklyScheduleServiceSchema).optional(),
      dateExceptions: z.array(DateExceptionSchema).optional(),
      availabilityBlocks: z.array(AvailabilityBlockSchema).optional(),
    })
    .default({}),
  remove: z
    .object({
      venueServices: IdListSchema.optional(),
      weeklySchedules: IdListSchema.optional(),
      weeklyScheduleServices: IdListSchema.optional(),
      dateExceptions: IdListSchema.optional(),
      availabilityBlocks: IdListSchema.optional(),
    })
    .default({}),
});

export const PutAvailabilityConfigV2BodySchema = z.object({
  expectedVersion: z.number().int().min(0),
  changes: AvailabilityConfigV2ChangesSchema,
});

export const AvailabilityConfigV2StateSchema = z.object({
  config: AvailabilityConfigV2Schema,
  version: z.number().int(),
  source: AvailabilityConfigSourceSchema,
  migrated: z.literal(true).optional(),
  legacyNotes: z
    .object({ unreadableDays: z.array(z.string()), coercions: z.array(z.string()) })
    .optional(),
  legacyProblem: z.object({ reason: z.string(), detail: z.string() }).optional(),
});

export const PreviewAvailabilityV2BodySchema = z.object({
  draft: z.object({
    changes: AvailabilityConfigV2ChangesSchema,
  }),
  scope: PreviewScopeSchema,
  focusDate: ServiceDateSchema,
  strandedOffset: z.number().int().min(0).default(0),
  compareWith: PreviewCompareWithSchema.default("saved"),
  partySize: z.number().int().min(1).max(PREVIEW_PARTY_MAX).default(PREVIEW_PARTY_DEFAULT),
});

/** One V2 closure target: either a DateException or an AvailabilityBlock. */
export const ClosureTargetV2Schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exception"), exception: DateExceptionSchema }),
  z.object({ kind: z.literal("block"), block: AvailabilityBlockSchema }),
]);

/** Replacement/edit rows applied atomically alongside a V2 closure target. */
export const ClosureAlongsideV2Schema = z.object({
  upsertExceptions: z.array(DateExceptionSchema).default([]),
  removeExceptions: IdListSchema.default([]),
  upsertBlocks: z.array(AvailabilityBlockSchema).default([]),
  removeBlocks: IdListSchema.default([]),
  replaces: ClosureTargetV2Schema.optional(),
});

export const ClosureImpactV2BodySchema = z.object({
  target: ClosureTargetV2Schema,
  alongside: ClosureAlongsideV2Schema.optional(),
});

export const CreateClosureV2BodySchema = z.object({
  expectedVersion: z.number().int().min(0),
  target: ClosureTargetV2Schema,
  alongside: ClosureAlongsideV2Schema.optional(),
  decisions: z.array(ClosureDecisionSchema).default([]),
  tellGivenBackGuests: z.boolean().optional(),
});

export const CreateClosuresV2BodySchema = z.object({
  expectedVersion: z.number().int().min(0),
  items: z
    .array(
      z.object({
        target: ClosureTargetV2Schema,
        decisions: z.array(ClosureDecisionSchema).default([]),
      })
    )
    .min(1)
    .max(MAX_CLOSURE_BATCH),
});

export const ReopenClosureV2BodySchema = z.object({
  tellCancelledGuests: z.boolean(),
  seen: ClosureTargetV2Schema.optional(),
  date: ServiceDateSchema.optional(),
});

export type AvailabilityConfigV2Changes = z.infer<typeof AvailabilityConfigV2ChangesSchema>;
export type PutAvailabilityConfigV2Body = z.infer<typeof PutAvailabilityConfigV2BodySchema>;
export type AvailabilityConfigV2State = z.infer<typeof AvailabilityConfigV2StateSchema>;
export type PreviewAvailabilityV2Body = z.input<typeof PreviewAvailabilityV2BodySchema>;
export type PreviewAvailabilityV2Parsed = z.infer<typeof PreviewAvailabilityV2BodySchema>;
export type ClosureTargetV2 = z.infer<typeof ClosureTargetV2Schema>;
export type ClosureAlongsideV2 = z.infer<typeof ClosureAlongsideV2Schema>;
export type ClosureImpactV2Body = z.infer<typeof ClosureImpactV2BodySchema>;
export type CreateClosureV2Body = z.infer<typeof CreateClosureV2BodySchema>;
export type CreateClosuresV2Body = z.infer<typeof CreateClosuresV2BodySchema>;
export type ReopenClosureV2Body = z.infer<typeof ReopenClosureV2BodySchema>;
