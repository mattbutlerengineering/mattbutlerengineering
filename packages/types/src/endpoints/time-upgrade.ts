/**
 * Guest manage-token endpoints for reservation time-upgrade authorizations (#13118).
 * Authenticated exclusively via the existing manage token (`manageTokenScoped`).
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  CreateTimeUpgradeAuthorizationBodySchema,
  ReservationTimeUpgradeAuthorizationSchema,
  RevokeTimeUpgradeAuthorizationBodySchema,
  TimeUpgradeAuthorizationViewSchema,
} from "../schemas/time-upgrade.js";

export const MANAGE_TIME_UPGRADE_PATH = "/public/v1/reservations/manage/time-upgrade";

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
      409: coded("Reservation changed, not confirmed, or an authorization is already active"),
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
