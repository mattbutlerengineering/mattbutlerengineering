/**
 * Guest manage-token endpoints for reservation time-upgrade authorizations (#13118)
 * and staff/operator venue endpoints for pause controls, live changed-reservation
 * view, and aggregate pilot outcomes (#13124).
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  AcknowledgeTimeUpgradeFollowUpBodySchema,
  CreateTimeUpgradeAuthorizationBodySchema,
  ReservationTimeUpgradeAuthorizationSchema,
  RevokeTimeUpgradeAuthorizationBodySchema,
  SetVenueTimeUpgradeModeBodySchema,
  TimeUpgradeAuthorizationViewSchema,
  TimeUpgradeChangesQuerySchema,
  TimeUpgradeChangeSummarySchema,
  TimeUpgradePilotReportSchema,
  TimeUpgradeReportQuerySchema,
  VenueTimeUpgradeSettingsSchema,
} from "../schemas/time-upgrade.js";

export const MANAGE_TIME_UPGRADE_PATH = "/public/v1/reservations/manage/time-upgrade";
// Split from the version prefix so the route-string ratchet counts definitions in one place (app.ts pattern).
const API_ROOT = "/api";
const VENUE_TIME_UPGRADES_PATH = `${API_ROOT}/v1/venues/:id/time-upgrades`;

const codedProblemBody = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  code: z.string().optional(),
  details: z.unknown().optional(),
});

const coded = (description: string) => ({ description, body: codedProblemBody });
const tokenInvalid = problem("Manage token invalid or malformed");

const RevokeParamsSchema = z.object({
  authorizationId: z.string().min(1).describe("Time-upgrade authorization ID"),
});

const VenueIdParamsSchema = z.object({
  id: z.string().min(1).describe("Venue ID"),
});

const VenueAuthorizationParamsSchema = z.object({
  id: z.string().min(1).describe("Venue ID"),
  authorizationId: z.string().min(1).describe("Time-upgrade authorization ID"),
});

export const timeUpgradeEndpoints = {
  create: defineEndpoint({
    method: "POST",
    path: MANAGE_TIME_UPGRADE_PATH,
    body: CreateTimeUpgradeAuthorizationBodySchema,
    responses: {
      201: {
        description: "Created active time-upgrade authorization",
        body: z.object({ data: ReservationTimeUpgradeAuthorizationSchema }),
      },
      400: coded("Manage token missing or invalid request body"),
      401: tokenInvalid,
      403: coded("Manage token or requested venue does not match the reservation"),
      404: coded("Reservation not found"),
      409: coded(
        "Time upgrades disabled for venue, reservation changed, not confirmed, or an authorization is already active"
      ),
      410: coded("Manage link has expired"),
      422: coded("Reservation or target time is not eligible for a time upgrade"),
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: MANAGE_TIME_UPGRADE_PATH,
    query: z.object({
      token: z.string().optional().describe("Guest manage token (alternative to Bearer header)"),
    }),
    responses: {
      200: {
        description: "Active authorization (if any) and withdrawal history",
        body: z.object({ data: TimeUpgradeAuthorizationViewSchema }),
      },
      400: coded("Manage token missing"),
      401: tokenInvalid,
      403: coded("Manage token does not match the reservation"),
      404: coded("Reservation not found"),
      410: coded("Manage link has expired"),
    },
  }),
  revoke: defineEndpoint({
    method: "DELETE",
    path: `${MANAGE_TIME_UPGRADE_PATH}/:authorizationId`,
    params: RevokeParamsSchema,
    body: RevokeTimeUpgradeAuthorizationBodySchema.optional(),
    responses: {
      200: {
        description: "Authorization withdrawn (idempotent if already withdrawn)",
        body: z.object({ data: ReservationTimeUpgradeAuthorizationSchema }),
      },
      400: coded("Manage token missing or invalid revoke body"),
      401: tokenInvalid,
      403: coded("Manage token does not match the reservation"),
      404: coded("Reservation or authorization not found"),
      409: coded("Authorization already consumed, expired, or version conflict"),
      410: coded("Manage link has expired"),
    },
  }),
};

export const venueTimeUpgradeEndpoints = {
  getSettings: defineEndpoint({
    method: "GET",
    path: `${VENUE_TIME_UPGRADES_PATH}/settings`,
    params: VenueIdParamsSchema,
    responses: {
      200: {
        description: "Current venue time-upgrade mode and counts",
        body: z.object({ data: VenueTimeUpgradeSettingsSchema }),
      },
      401: problem("Authentication required"),
      403: problem("No access to this venue"),
      404: problem("Venue not found"),
    },
  }),
  setMode: defineEndpoint({
    method: "PATCH",
    path: `${VENUE_TIME_UPGRADES_PATH}/mode`,
    params: VenueIdParamsSchema,
    body: SetVenueTimeUpgradeModeBodySchema,
    responses: {
      200: {
        description: "Updated venue time-upgrade mode",
        body: z.object({ data: VenueTimeUpgradeSettingsSchema }),
      },
      400: problem("Invalid time-upgrade mode"),
      401: problem("Authentication required"),
      403: problem("Caller is not authorized to change time-upgrade mode for this venue"),
      404: problem("Venue not found"),
    },
  }),
  listChanges: defineEndpoint({
    method: "GET",
    path: `${VENUE_TIME_UPGRADES_PATH}/changes`,
    params: VenueIdParamsSchema,
    query: TimeUpgradeChangesQuerySchema,
    responses: {
      200: {
        description: "Time-upgrade changes with original/current times and notification state",
        body: z.object({ data: z.array(TimeUpgradeChangeSummarySchema) }),
      },
      400: problem("Invalid filter parameters"),
      401: problem("Authentication required"),
      403: problem("No access to this venue"),
      404: problem("Venue not found"),
    },
  }),
  getReport: defineEndpoint({
    method: "GET",
    path: `${VENUE_TIME_UPGRADES_PATH}/report`,
    params: VenueIdParamsSchema,
    query: TimeUpgradeReportQuerySchema,
    responses: {
      200: {
        description: "Aggregate non-PII pilot outcome report",
        body: z.object({ data: TimeUpgradePilotReportSchema }),
      },
      400: problem("Invalid report date range"),
      401: problem("Authentication required"),
      403: problem("No access to this venue"),
      404: problem("Venue not found"),
    },
  }),
  acknowledgeFollowUp: defineEndpoint({
    method: "POST",
    path: `${VENUE_TIME_UPGRADES_PATH}/:authorizationId/follow-up`,
    params: VenueAuthorizationParamsSchema,
    body: AcknowledgeTimeUpgradeFollowUpBodySchema.optional(),
    responses: {
      200: {
        description: "Manual host follow-up recorded for a failed or pending move notice",
        body: z.object({ data: TimeUpgradeChangeSummarySchema }),
      },
      400: problem("Invalid follow-up request body"),
      401: problem("Authentication required"),
      403: problem("No access to this venue"),
      404: problem("Time-upgrade notification not found"),
      409: problem("Notification does not require manual follow-up"),
    },
  }),
};
