/**
 * A floor plan proposal: table rows that are checked against upcoming
 * reservations and written only when a manager applies them. The wire contract
 * of `POST /api/v1/floor-plans/:id/proposal` and of the chat's
 * `floor_plan_proposal` stream event.
 */
import { z } from "zod";
import { TableSchema } from "./floor-plan.js";

/** The most rows one proposal request may carry. */
export const FLOOR_PLAN_PROPOSAL_MAX_ROWS = 60;

/** A new table's footprint per shape, matching what the canvas draws. */
export const TABLE_SHAPE_DEFAULTS = {
  rectangle: { width: 80, height: 60 },
  square: { width: 60, height: 60 },
  circle: { width: 70, height: 70 },
} as const;

const shape = z.enum(["rectangle", "circle", "square"]);
const tableName = z.string().trim().min(1).max(50);
const seats = z.number().int().min(1).max(100);

/** The table a row changes, and the version of it the row was made from. */
const target = { tableId: z.string().min(1), baseUpdatedAt: z.string().min(1) };

export const FloorPlanProposalRowSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add"),
    name: tableName,
    seats,
    shape,
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
    sectionId: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal("update"),
    ...target,
    seats: seats.optional(),
    name: tableName.optional(),
    shape: shape.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  }),
  z.object({ op: z.literal("remove"), ...target }),
]);

export const FloorPlanBlockedSchema = z.object({
  tableId: z.string(),
  tableName: z.string(),
  reason: z.enum(["has_upcoming", "seats_below_party", "being_booked"]),
  bookings: z.array(
    z.object({
      reservationId: z.string(),
      guestName: z.string().nullable(),
      date: z.string(),
      startTime: z.string(),
      partySize: z.number().int(),
    })
  ),
});

export const FloorPlanProposalBodySchema = z.object({
  rows: z.array(FloorPlanProposalRowSchema).min(1).max(FLOOR_PLAN_PROPOSAL_MAX_ROWS),
  /** Check the rows and write nothing. */
  dryRun: z.boolean().optional(),
});

export const FloorPlanProposalResultSchema = z.object({
  applied: z.array(TableSchema),
  blocked: z.array(FloorPlanBlockedSchema),
});

/** The 409 of an apply that wrote nothing, as problem details with its rows. */
export const FloorPlanProposalConflictSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  code: z.enum(["blocked", "stale"]),
  /** code `blocked`: the rows' tables that a booking holds. */
  blocked: z.array(FloorPlanBlockedSchema).optional(),
  /** code `stale`: the tables changed since the proposal was made. */
  staleTableIds: z.array(z.string()).optional(),
});

export const FloorPlanProposalSchema = z.object({
  proposalId: z.string(),
  floorPlanId: z.string(),
  rows: z.array(FloorPlanProposalRowSchema),
  blocked: z.array(FloorPlanBlockedSchema),
});

export type FloorPlanProposalRow = z.infer<typeof FloorPlanProposalRowSchema>;
export type FloorPlanBlocked = z.infer<typeof FloorPlanBlockedSchema>;
export type FloorPlanProposal = z.infer<typeof FloorPlanProposalSchema>;
/** The chat stream line that carries a proposal to the floor plan editor. */
export interface FloorPlanProposalEvent {
  readonly type: "floor_plan_proposal";
  readonly proposal: FloorPlanProposal;
}
export type FloorPlanProposalResult = z.infer<typeof FloorPlanProposalResultSchema>;
