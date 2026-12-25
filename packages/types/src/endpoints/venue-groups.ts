/**
 * Venue groups, declared once (#9657): list, read, create, update and delete.
 * Admin-only, mounted under the venues plugin at `/api/v1/venues/groups`.
 *
 * The error statuses are the ones the hand-written routes declared, so their
 * problem bodies still go through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { paginatedResponseSchema } from "../schemas/common.js";
import {
  CreateVenueGroupBodySchema,
  ListVenueGroupsQuerySchema,
  UpdateVenueGroupBodySchema,
} from "../schemas/reservation-requests.js";
import { VenueGroupSchema } from "../schemas/venue.js";

export const VENUE_GROUPS_PREFIX = "/api/v1/venues/groups";

const GROUP_PATH = `${VENUE_GROUPS_PREFIX}/:id` as const;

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
