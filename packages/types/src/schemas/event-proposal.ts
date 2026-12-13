import { z } from "zod";

/** Most tables one event arrangement can join. */
export const EVENT_PROPOSAL_MAX_TABLES = 50;

/** The Postgres INT ceiling the money columns share; larger values would 500 on insert. */
const MAX_CENTS = 2_147_483_647;

/**
 * Owner body to create or revise a proposal (The Big Table, #11562): the tables
 * snapped into one arrangement plus the terms. Money is integer cents.
 */
export const EventProposalBodySchema = z.object({
  tableIds: z
    .array(z.string().min(1))
    .min(1)
    .max(EVENT_PROPOSAL_MAX_TABLES)
    .refine((ids) => new Set(ids).size === ids.length, "A table can join an arrangement once"),
  pricePerHeadCents: z.number().int().min(0).max(MAX_CENTS).optional(),
  minimumSpendCents: z.number().int().min(0).max(MAX_CENTS).optional(),
  depositCents: z.number().int().min(0).max(MAX_CENTS),
});

export const EVENT_PROPOSAL_STATUSES = [
  "DRAFT",
  "SENT",
  "ACCEPTED",
  "DECLINED",
  "EXPIRED",
] as const;

/** A proposal as the owner builder reads it. The public token is never part of it. */
export const EventProposalSummarySchema = z.object({
  id: z.string(),
  requestId: z.string(),
  tableIds: z.array(z.string()),
  seatCount: z.number().int(),
  pricePerHeadCents: z.number().int().nullable(),
  minimumSpendCents: z.number().int().nullable(),
  depositCents: z.number().int(),
  status: z.enum(EVENT_PROPOSAL_STATUSES),
  createdAt: z.string(),
});

/** Returned once by `send`: the only time the plaintext link exists. */
export const EventProposalSentSchema = z.object({
  proposal: EventProposalSummarySchema,
  link: z.string(),
});

export type EventProposalBody = z.infer<typeof EventProposalBodySchema>;
export type EventProposalSummary = z.infer<typeof EventProposalSummarySchema>;
export type EventProposalSent = z.infer<typeof EventProposalSentSchema>;
