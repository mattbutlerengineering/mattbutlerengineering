import { z } from "zod";

export const RECOVERY_CASE_STATUSES = ["OPEN", "DRAFTED", "RESOLVED", "DISMISSED"] as const;
export const RecoveryCaseStatusSchema = z.enum(RECOVERY_CASE_STATUSES);
export type RecoveryCaseStatus = z.infer<typeof RecoveryCaseStatusSchema>;

export const RECOVERY_CASE_SOURCES = ["FEEDBACK", "MANUAL"] as const;
export const RecoveryCaseSourceSchema = z.enum(RECOVERY_CASE_SOURCES);
export type RecoveryCaseSource = z.infer<typeof RecoveryCaseSourceSchema>;

export const RECOVERY_CASE_SUMMARY_MAX = 500;
export const RECOVERY_CASE_RESOLUTION_NOTE_MAX = 4000;

export const RecoveryCaseTimingDeltasSchema = z.object({
  scheduledStartTime: z.string(),
  scheduledEndTime: z.string(),
  seatedAt: z.string().nullable(),
  departedAt: z.string().nullable(),
  seatedDelayMinutes: z.number().int().nullable(),
  departedDeltaMinutes: z.number().int().nullable(),
  diningDurationMinutes: z.number().int().nullable(),
});
export type RecoveryCaseTimingDeltas = z.infer<typeof RecoveryCaseTimingDeltasSchema>;

export const RecoveryCaseEvidenceSnapshotSchema = z.object({
  version: z.literal(1),
  assembledAt: z.string(),
  venueId: z.string(),
  reservation: z
    .object({
      id: z.string(),
      date: z.string(),
      startTime: z.string(),
      endTime: z.string(),
      partySize: z.number().int(),
      status: z.string(),
      tableId: z.string(),
      tableName: z.string().nullable(),
      source: z.string().nullable(),
      cancellationReason: z.string().nullable(),
      cancellationNote: z.string().nullable(),
      overrideReason: z.string().nullable(),
      overrideLimits: z.array(z.string()),
    })
    .nullable(),
  timing: RecoveryCaseTimingDeltasSchema.nullable(),
  reservationEvents: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      actorType: z.string(),
      actedVia: z.string().nullable(),
      fromState: z.unknown(),
      toState: z.unknown(),
      createdAt: z.string(),
    })
  ),
  tableEvents: z.array(
    z.object({
      id: z.string(),
      tableId: z.string(),
      fromStatus: z.string(),
      toStatus: z.string(),
      actorType: z.string(),
      actedVia: z.string().nullable(),
      createdAt: z.string(),
    })
  ),
  waitlistEntries: z.array(
    z.object({
      id: z.string(),
      status: z.string(),
      partySize: z.number().int(),
      position: z.number().int(),
      estimatedWaitMinutes: z.number().int().nullable(),
      notifiedAt: z.string().nullable(),
      expiresAt: z.string().nullable(),
      createdAt: z.string(),
    })
  ),
  deposit: z
    .object({
      id: z.string(),
      amountCents: z.number().int(),
      currency: z.string(),
      status: z.string(),
      forfeitOrigin: z.string().nullable(),
      feeAmountCents: z.number().int().nullable(),
      refundAmountCents: z.number().int().nullable(),
      /** Set when the guest dined at an upgraded table: only this much was charged (#14805). */
      upgradeFeeChargedCents: z.number().int().nullable().optional(),
      postCaptureRefundCents: z.number().int().nullable(),
      heldAt: z.string().nullable(),
      appliedAt: z.string().nullable(),
      refundedAt: z.string().nullable(),
      forfeitedAt: z.string().nullable(),
      uncollectableAt: z.string().nullable(),
    })
    .nullable(),
  feedback: z
    .object({
      id: z.string(),
      rating: z.number().int().min(1).max(5),
      tags: z.array(z.string()),
      comment: z.string().nullable(),
      submittedAt: z.string(),
    })
    .nullable(),
});
export type RecoveryCaseEvidenceSnapshot = z.infer<typeof RecoveryCaseEvidenceSnapshotSchema>;

export const RecoveryCaseSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  status: RecoveryCaseStatusSchema,
  source: RecoveryCaseSourceSchema,
  reservationId: z.string().nullable(),
  feedbackId: z.string().nullable(),
  summary: z.string(),
  evidenceSnapshot: RecoveryCaseEvidenceSnapshotSchema,
  resolutionNote: z.string().nullable(),
  resolvedBySub: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RecoveryCase = z.infer<typeof RecoveryCaseSchema>;

export const RecoveryCaseListQuerySchema = z.object({
  venueId: z.string().min(1),
  status: RecoveryCaseStatusSchema.optional(),
});
export type RecoveryCaseListQuery = z.infer<typeof RecoveryCaseListQuerySchema>;

export const RecoveryCaseVenueQuerySchema = z.object({
  venueId: z.string().min(1),
});

/** What a guest who rated their visit 4 or 5 wrote; lower ratings open a recovery case (#15045). */
export const GuestNoteSchema = z.object({
  id: z.string(),
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.string()),
  comment: z.string(),
  submittedAt: z.string(),
  reservation: z.object({
    id: z.string(),
    guestName: z.string().nullable(),
    /** Service date, YYYY-MM-DD. */
    date: z.string(),
    startTime: z.string(),
  }),
});
export type GuestNote = z.infer<typeof GuestNoteSchema>;

export const CreateRecoveryCaseBodySchema = z.object({
  summary: z.string().min(1).max(RECOVERY_CASE_SUMMARY_MAX).regex(/\S/, "Summary cannot be blank"),
  reservationId: z.string().min(1).optional(),
});
export type CreateRecoveryCaseBody = z.infer<typeof CreateRecoveryCaseBodySchema>;

export const UpdateRecoveryCaseBodySchema = z.object({
  status: RecoveryCaseStatusSchema.optional(),
  summary: z
    .string()
    .min(1)
    .max(RECOVERY_CASE_SUMMARY_MAX)
    .regex(/\S/, "Summary cannot be blank")
    .optional(),
  resolutionNote: z.string().max(RECOVERY_CASE_RESOLUTION_NOTE_MAX).nullable().optional(),
});
export type UpdateRecoveryCaseBody = z.infer<typeof UpdateRecoveryCaseBodySchema>;
