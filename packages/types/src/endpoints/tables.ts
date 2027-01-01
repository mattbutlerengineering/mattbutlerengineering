/**
 * Table management, declared once (#9657): list, read, create, update, status
 * change and delete. A venue is named by the table (`:id`), the body or the
 * list's optional `venueId` filter.
 *
 * The error statuses are the ones the hand-written routes declared, so their
 * problem bodies still go through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { paginatedResponseSchema } from "../schemas/common.js";
import { TableSchema, TableStatusSchema } from "../schemas/floor-plan.js";
import {
  CreateTableBodySchema,
  ListTablesQuerySchema,
  UpdateTableBodySchema,
  UpdateTableStatusBodySchema,
} from "../schemas/reservation-requests.js";

export const TABLES_PREFIX = "/api/v1/tables";

const TABLE_PATH = `${TABLES_PREFIX}/:id` as const;

const tableParams = z.object({ id: z.string().describe("Unique table identifier") });
const tableBody = z.object({ data: TableSchema });

const authRequired = problem("Authentication required");
const tableNotFound = problem("Table not found");
const serverError = problem("Internal server error");

export const tableEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: TABLES_PREFIX,
    query: ListTablesQuerySchema,
    responses: {
      200: {
        description: "Successful response with paginated table list",
        body: paginatedResponseSchema(TableSchema),
      },
      500: serverError,
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: TABLE_PATH,
    params: tableParams,
    responses: {
      200: { description: "Table found", body: tableBody },
      404: tableNotFound,
      500: serverError,
    },
  }),
  create: defineEndpoint({
    method: "POST",
    path: TABLES_PREFIX,
    body: CreateTableBodySchema,
    responses: {
      201: { description: "Table created successfully", body: tableBody },
      400: problem("Invalid request body or table name already exists"),
      401: authRequired,
      403: problem("The floor plan does not belong to the venue"),
      500: serverError,
    },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: TABLE_PATH,
    params: tableParams,
    body: UpdateTableBodySchema,
    responses: {
      200: { description: "Table updated successfully", body: tableBody },
      401: authRequired,
      403: problem("Requested floor plan belongs to a different venue"),
      404: tableNotFound,
      500: serverError,
    },
  }),
  updateStatus: defineEndpoint({
    method: "PATCH",
    path: `${TABLE_PATH}/status`,
    params: tableParams,
    body: UpdateTableStatusBodySchema,
    responses: {
      200: {
        description: "Table status updated successfully",
        body: tableBody.extend({
          // Clearing the table is about to complete its party's booking. For this long,
          // setting it OCCUPIED for that booking takes the clear back (#14683).
          undo: z.object({ reservationId: z.string(), forMs: z.number().int() }).optional(),
          // For this long, sending this status with `stepBack` takes the change back (ADR-099).
          stepBack: z.object({ status: TableStatusSchema, forMs: z.number().int() }).optional(),
        }),
      },
      400: problem("Invalid status value"),
      401: authRequired,
      404: tableNotFound,
      500: serverError,
    },
  }),
  delete: defineEndpoint({
    method: "DELETE",
    path: TABLE_PATH,
    params: tableParams,
    responses: {
      204: { description: "Table deleted successfully", body: null },
      401: authRequired,
      404: tableNotFound,
      409: problem("Table has reservations and cannot be deleted"),
      500: serverError,
    },
  }),
};
