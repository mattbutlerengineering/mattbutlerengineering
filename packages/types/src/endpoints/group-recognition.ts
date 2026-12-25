/**
 * Guest manage-token endpoints for opt-in cross-venue group recognition consent (#13703).
 * Authenticated exclusively by the existing manage token (`manageTokenScoped`).
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { GroupGuestConsentStatusSchema } from "../schemas/guest.js";

export const MANAGE_GROUP_RECOGNITION_PATH = "/public/v1/reservations/manage/group-recognition";

const consentBody = z.object({ data: GroupGuestConsentStatusSchema });
const tokenQuery = z.object({
  token: z.string().optional().describe("Guest manage token (alternative to Bearer header)"),
});

const tokenInvalid = problem("Manage token invalid or malformed");
const tokenMissing = problem("Manage token missing");
const tokenForbidden = problem("Manage token does not match the reservation");
const reservationNotFound = problem("Reservation not found");
const tokenExpired = problem("Manage link has expired");

export const groupRecognitionEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: MANAGE_GROUP_RECOGNITION_PATH,
    query: tokenQuery,
    responses: {
      200: {
        description: "Current cross-venue group recognition consent status",
        body: consentBody,
      },
      400: tokenMissing,
      401: tokenInvalid,
      403: tokenForbidden,
      404: reservationNotFound,
      410: tokenExpired,
    },
  }),
  enable: defineEndpoint({
    method: "POST",
    path: MANAGE_GROUP_RECOGNITION_PATH,
    query: tokenQuery,
    responses: {
      200: {
        description: "Cross-venue group recognition consent granted",
        body: consentBody,
      },
      400: tokenMissing,
      401: tokenInvalid,
      403: tokenForbidden,
      404: reservationNotFound,
      409: problem("Email required or cross-venue recognition disabled for this venue"),
      410: tokenExpired,
    },
  }),
  revoke: defineEndpoint({
    method: "DELETE",
    path: MANAGE_GROUP_RECOGNITION_PATH,
    query: tokenQuery,
    responses: {
      200: {
        description: "Cross-venue group recognition consent revoked (idempotent)",
        body: consentBody,
      },
      400: tokenMissing,
      401: tokenInvalid,
      403: tokenForbidden,
      404: reservationNotFound,
      410: tokenExpired,
    },
  }),
};
