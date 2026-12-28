/**
 * Venue groups, declared once (#9657): list, read, create, update and delete.
 * Admin-only, mounted under the venues plugin at `/api/v1/venues/groups`.
 *
 * The error statuses are the ones the hand-written routes declared, so their
 * problem bodies still go through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { ServiceDateSchema } from "../schemas/availability-config.js";
import { paginatedResponseSchema } from "../schemas/common.js";
import {
  CreateVenueGroupBodySchema,
  ListVenueGroupsQuerySchema,
  UpdateVenueGroupBodySchema,
} from "../schemas/reservation-requests.js";
import { VenueGroupSchema } from "../schemas/venue.js";

export const VENUE_GROUPS_PREFIX = "/api/v1/venues/groups";
const API_V1_ROOT = VENUE_GROUPS_PREFIX.slice(0, VENUE_GROUPS_PREFIX.indexOf("/venues/"));
export const VENUE_GROUP_TONIGHT_PREFIX = `${API_V1_ROOT}/venue-groups`;

const GROUP_PATH = `${VENUE_GROUPS_PREFIX}/:id` as const;
const GROUP_TONIGHT_PATH = `${VENUE_GROUP_TONIGHT_PREFIX}/:groupId/tonight` as const;

const groupParams = z.object({ id: z.string().describe("Unique venue group identifier") });
const groupBody = z.object({ data: VenueGroupSchema });

const authRequired = problem("Authentication required");
const forbidden = problem("Forbidden");
const groupNotFound = problem("Venue group not found");

export const venueGroupEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: VENUE_GROUPS_PREFIX,
    query: ListVenueGroupsQuerySchema,
    responses: {
      200: {
        description: "Successful response with paginated venue group list",
        body: paginatedResponseSchema(VenueGroupSchema),
      },
      401: authRequired,
      500: problem("Internal server error"),
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: GROUP_PATH,
    params: groupParams,
    responses: {
      200: { description: "Venue group found", body: groupBody },
      401: authRequired,
      403: forbidden,
      404: groupNotFound,
    },
  }),
  create: defineEndpoint({
    method: "POST",
    path: VENUE_GROUPS_PREFIX,
    body: CreateVenueGroupBodySchema,
    responses: {
      201: { description: "Venue group created successfully", body: groupBody },
      400: problem("Invalid request body or slug already exists"),
      401: authRequired,
      403: forbidden,
    },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: GROUP_PATH,
    params: groupParams,
    body: UpdateVenueGroupBodySchema,
    responses: {
      200: { description: "Venue group updated successfully", body: groupBody },
      400: problem("Invalid request body"),
      401: authRequired,
      403: forbidden,
      404: groupNotFound,
    },
  }),
  delete: defineEndpoint({
    method: "DELETE",
    path: GROUP_PATH,
    params: groupParams,
    responses: {
      204: { description: "Venue group deleted successfully", body: null },
      401: authRequired,
      403: forbidden,
      404: groupNotFound,
      409: problem("Venue group has venues and cannot be deleted"),
    },
  }),
};

const VenueGroupTonightVenueSchema = z.object({
  venueId: z.string(),
  name: z.string(),
  slug: z.string(),
  ianaTimezone: z.string(),
  currencyCode: z.string(),
  /** Venue-local civil service date (YYYY-MM-DD), never UTC. */
  serviceDate: ServiceDateSchema,
  /** Sum of party sizes for PENDING, CONFIRMED, and COMPLETED reservations on `serviceDate`. */
  bookedCovers: z.number().int().nonnegative(),
  /** Sum of party sizes for PENDING or CONFIRMED reservations currently in `[startTime, endTime)`. */
  seatedCovers: z.number().int().nonnegative(),
  /** Sum of party sizes for COMPLETED reservations on `serviceDate`. */
  completedCovers: z.number().int().nonnegative(),
  /** Count of walk-in waitlist entries in `waiting` or `notified` status. */
  activeWaitlistCount: z.number().int().nonnegative(),
  /** Highest `estimatedWaitMinutes` across active waitlist entries, or null if none set. */
  maxEstimatedWaitMinutes: z.number().int().nonnegative().nullable(),
  /** Sum of `amountCents` for `pending` or `held` deposits on `serviceDate` reservations. */
  openDepositExposureCents: z.number().int().nonnegative(),
  /** Count of `pending` or `held` deposits on `serviceDate` reservations. */
  openDepositCount: z.number().int().nonnegative(),
  /** Total no-slot searches recorded in the Lost Demand Ledger for `serviceDate`. */
  lostDemandMissesToday: z.number().int().nonnegative(),
  /**
   * @deprecated Always false. It reported a permission, not a closed venue (#14511); still sent so a
   * page loaded before the change can read the answer. Remove after one release (#14514).
   */
  hostEmergencyClose: z.boolean().optional(),
});

export type VenueGroupTonightVenue = z.infer<typeof VenueGroupTonightVenueSchema>;

const VenueGroupTonightTotalsSchema = z.object({
  venueCount: z.number().int().nonnegative(),
  bookedCovers: z.number().int().nonnegative(),
  seatedCovers: z.number().int().nonnegative(),
  completedCovers: z.number().int().nonnegative(),
  activeWaitlistCount: z.number().int().nonnegative(),
  maxEstimatedWaitMinutes: z.number().int().nonnegative().nullable(),
  openDepositExposureCents: z.number().int().nonnegative(),
  openDepositCount: z.number().int().nonnegative(),
  lostDemandMissesToday: z.number().int().nonnegative(),
  /** @deprecated Always 0, as `hostEmergencyClose` above. */
  emergencyClosedCount: z.number().int().nonnegative().optional(),
});

export type VenueGroupTonightTotals = z.infer<typeof VenueGroupTonightTotalsSchema>;

const VenueGroupTonightSchema = z.object({
  groupId: z.string(),
  /** ISO-8601 timestamp when the portfolio snapshot was computed. */
  asOf: z.string(),
  totals: VenueGroupTonightTotalsSchema,
  venues: z.array(VenueGroupTonightVenueSchema),
});

export type VenueGroupTonight = z.infer<typeof VenueGroupTonightSchema>;

/**
 * Counts-only Group Tonight portfolio aggregator (#13699).
 *
 * Exported as a singular `*Endpoint` (like `confirmAttendanceEndpoint`) so the
 * existing `venueGroupEndpoints` definition and `register-endpoint.compat.golden.json`
 * stay untouched.
 */
export const venueGroupTonightEndpoint = defineEndpoint({
  method: "GET",
  path: GROUP_TONIGHT_PATH,
  params: z.object({ groupId: z.string().describe("Unique venue group identifier") }),
  responses: {
    200: {
      description: "Counts-only live service metrics for authorized venues in the group",
      body: z.object({ data: VenueGroupTonightSchema }),
    },
    401: authRequired,
    403: forbidden,
  },
});
