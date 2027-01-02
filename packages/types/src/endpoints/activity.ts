/**
 * Venue group activity timeline endpoint contract (#13898).
 *
 * Reuses existing append-only audit tables (`ReservationEvent`, `TableEvent`,
 * `AvailabilityChange`) with zero guest PII in summaries.
 */
import { z } from "zod";
import { AvailabilityChangeEntrySchema } from "../schemas/availability-config-api.js";
import { defineEndpoint, problem } from "./define.js";

// Split so the route-string ratchet counts the definition site cleanly (matches venue-groups.ts / app.ts).
const API_ROOT = "/api";
export const ACTIVITY_PATH = `${API_ROOT}/venues/activity` as const;
export const ACTIVITY_DEFAULT_LIMIT = 30;
export const ACTIVITY_MAX_LIMIT = 100;
/** Longest `q` the server accepts; the Activity search box and `?q=` stay within it (#15771). */
export const ACTIVITY_SEARCH_MAX_LENGTH = 100;

export const ACTIVITY_CATEGORIES = ["reservation", "table", "availability"] as const;
export const ActivityCategorySchema = z.enum(ACTIVITY_CATEGORIES);
export type ActivityCategory = z.infer<typeof ActivityCategorySchema>;

export const ACTIVITY_ACTOR_TYPES = ["staff", "guest", "system"] as const;
export const ActivityActorTypeSchema = z.enum(ACTIVITY_ACTOR_TYPES);
export type ActivityActorType = z.infer<typeof ActivityActorTypeSchema>;

export const ACTIVITY_QUERY_ACTOR_TYPES = ["staff", "guest", "system", "agent"] as const;
export const ActivityQueryActorTypeSchema = z.enum(ACTIVITY_QUERY_ACTOR_TYPES);
export type ActivityQueryActorType = z.infer<typeof ActivityQueryActorTypeSchema>;

export const ActivityQuerySchema = z.object({
  venueGroupId: z.string().min(1).optional(),
  venueId: z.string().min(1).optional(),
  /** Comma-separated subset of `reservation`, `table`, `availability`. */
  categories: z.string().min(1).optional(),
  actorType: ActivityQueryActorTypeSchema.optional(),
  /** ISO-8601 date (`YYYY-MM-DD`) or timestamp (inclusive lower bound). */
  from: z.string().min(1).optional(),
  /** ISO-8601 date (`YYYY-MM-DD`) or timestamp (inclusive upper bound). */
  to: z.string().min(1).optional(),
  q: z.string().max(ACTIVITY_SEARCH_MAX_LENGTH).optional(),
  /**
   * Comma-separated codes of the entries whose words on the caller's screen hold `q`, e.g.
   * `reservation:cancelled,table:DIRTY`. They match too, since `summary` is always English.
   */
  shown: z.string().max(1000).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(ACTIVITY_MAX_LIMIT).default(ACTIVITY_DEFAULT_LIMIT),
});
export type ActivityQuery = z.input<typeof ActivityQuerySchema>;
export type ActivityQueryParsed = z.infer<typeof ActivityQuerySchema>;

export const ActivityDetailSchema = z.object({
  reservationId: z.string().optional(),
  tableId: z.string().optional(),
  tableNumber: z.string().optional(),
  floorPlanId: z.string().optional(),
  serviceDate: z.string().optional(),
  startTime: z.string().optional(),
  partySize: z.number().int().positive().optional(),
  fromStatus: z.string().optional(),
  toStatus: z.string().optional(),
  /** What the guest sent, e.g. "running-late" (`guest_signal`). */
  signal: z.string().optional(),
  /** How late the guest said they are, in minutes. */
  signalMinutes: z.number().int().positive().optional(),
  /** True when a `moved` reservation changed table, not only its date or time. */
  movedTable: z.boolean().optional(),
  /** The change itself, on an `availability` entry: its facts, and whether undo is on offer. */
  change: AvailabilityChangeEntrySchema.optional(),
});
export type ActivityDetail = z.infer<typeof ActivityDetailSchema>;

export const ActivityItemSchema = z.object({
  /** `<category>:<rowId>` */
  id: z.string(),
  category: ActivityCategorySchema,
  kind: z.string(),
  /** ISO-8601 timestamp */
  occurredAt: z.string(),
  venueId: z.string(),
  venueName: z.string(),
  actorType: ActivityActorTypeSchema,
  actorId: z.string().nullable(),
  actorName: z.string().nullable(),
  actedVia: z.literal("agent").nullable(),
  /** Non-PII operational description. */
  summary: z.string(),
  detail: ActivityDetailSchema.optional(),
});
export type ActivityItem = z.infer<typeof ActivityItemSchema>;

export const ActivityPageSchema = z.object({
  items: z.array(ActivityItemSchema),
  nextCursor: z.string().nullable(),
  venues: z.array(z.object({ id: z.string(), name: z.string() })),
  venueGroup: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type ActivityPage = z.infer<typeof ActivityPageSchema>;

export const activityEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: ACTIVITY_PATH,
    query: ActivityQuerySchema,
    responses: {
      200: {
        description: "A page of venue group activity timeline entries",
        body: ActivityPageSchema,
      },
      400: problem("Invalid query parameters or cursor"),
      401: problem("Authentication required"),
      403: problem("No access to the requested venue or venue group"),
      404: problem("No authorized venues found"),
    },
  }),
};
