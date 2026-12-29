import { z } from "zod";
import { EventTimeSchema, validateEventTimeWindow } from "./event-request.js";

/** Most tables one event arrangement can join. */
export const EVENT_PROPOSAL_MAX_TABLES = 50;

/** The Postgres INT ceiling the money columns share; larger values would 500 on insert. */
const MAX_CENTS = 2_147_483_647;

/**
 * Owner body to create or revise a proposal (The Big Table, #11562): the tables
 * snapped into one arrangement plus the terms. Money is integer cents.
 */
export const EventProposalBodySchema = z
  .object({
    tableIds: z
      .array(z.string().min(1))
      .min(1)
      .max(EVENT_PROPOSAL_MAX_TABLES)
      .refine((ids) => new Set(ids).size === ids.length, "A table can join an arrangement once"),
    startTime: EventTimeSchema.optional(),
    endTime: EventTimeSchema.optional(),
    menuId: z.string().min(1).max(100).optional(),
    pricePerHeadCents: z.number().int().min(0).max(MAX_CENTS).optional(),
    minimumSpendCents: z.number().int().min(0).max(MAX_CENTS).optional(),
    depositCents: z.number().int().min(0).max(MAX_CENTS),
  })
  .superRefine(validateEventTimeWindow);

export const EVENT_PROPOSAL_STATUSES = [
  "DRAFT",
  "SENT",
  "ACCEPTED",
  "CHANGES_REQUESTED",
  "DECLINED",
  "EXPIRED",
] as const;

/** A proposal as the owner builder reads it. The public token is never part of it. */
export const EventProposalSummarySchema = z.object({
  id: z.string(),
  requestId: z.string(),
  tableIds: z.array(z.string()),
  seatCount: z.number().int(),
  startTime: z.string().nullable().optional(),
  endTime: z.string().nullable().optional(),
  menuId: z.string().nullable().optional(),
  pricePerHeadCents: z.number().int().nullable(),
  minimumSpendCents: z.number().int().nullable(),
  depositCents: z.number().int(),
  status: z.enum(EVENT_PROPOSAL_STATUSES),
  expiresAt: z.string().nullable().optional(),
  acceptedAt: z.string().nullable().optional(),
  declineNote: z.string().nullable().optional(),
  createdAt: z.string(),
});

export const EventProposalListSchema = z.array(EventProposalSummarySchema);

/** Returned once by `send` or `reissue-link`: the only time the plaintext link exists. */
export const EventProposalSentSchema = z.object({
  proposal: EventProposalSummarySchema,
  link: z.string(),
  /** Set by `send` only: whether the guest was emailed the link. */
  emailSent: z.boolean().optional(),
});

/** Optional guest message when declining or requesting changes on a public proposal. */
export const PublicProposalDeclineBodySchema = z.object({
  note: z.string().trim().max(1000).optional(),
  /** True keeps the request open for a revised proposal; otherwise the answer is a final no. */
  requestChanges: z.boolean().optional(),
});

export type EventProposalStatus = (typeof EVENT_PROPOSAL_STATUSES)[number];
export type EventProposalBody = z.infer<typeof EventProposalBodySchema>;
export type EventProposalSummary = z.infer<typeof EventProposalSummarySchema>;
export type EventProposalSent = z.infer<typeof EventProposalSentSchema>;
export type PublicProposalDeclineBody = z.infer<typeof PublicProposalDeclineBodySchema>;
