/**
 * Floor plan management, declared once (#9657): the plans themselves and the
 * table-to-plan routes mounted beside them. A venue is named by the plan, the
 * table or the body, never a query, except the list's optional `venueId` filter.
 *
 * No error status is declared: the routes declared none, so their problem
 * bodies are sent as written rather than through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint } from "./define.js";
import { paginatedResponseSchema } from "../schemas/common.js";
import { FloorPlanSchema, TableSchema } from "../schemas/floor-plan.js";
import {
  AssignTableBodySchema,
  CreateFloorPlanBodySchema,
  ListFloorPlansQuerySchema,
  UpdateFloorPlanBodySchema,
  UpdateTablePositionsBodySchema,
} from "../schemas/reservation-requests.js";

export const FLOOR_PLANS_PREFIX = "/api/v1/floor-plans";

const PLAN_PATH = `${FLOOR_PLANS_PREFIX}/:id` as const;
const TABLE_PATH = `${FLOOR_PLANS_PREFIX}/tables/:tableId` as const;

const planParams = z.object({ id: z.string() });
const tableParams = z.object({ tableId: z.string() });
const planBody = z.object({ data: FloorPlanSchema });
const tableBody = z.object({ data: TableSchema });

export const floorPlanEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: FLOOR_PLANS_PREFIX,
    query: ListFloorPlansQuerySchema,
    responses: { 200: { body: paginatedResponseSchema(FloorPlanSchema) } },
  }),
  getActiveForVenue: defineEndpoint({
    method: "GET",
    path: `${FLOOR_PLANS_PREFIX}/venue/:venueId/active`,
    params: z.object({ venueId: z.string() }),
    responses: { 200: { body: planBody } },
  }),
  get: defineEndpoint({
    method: "GET",
    path: PLAN_PATH,
    params: planParams,
    responses: { 200: { body: planBody } },
  }),
  create: defineEndpoint({
    method: "POST",
    path: FLOOR_PLANS_PREFIX,
    body: CreateFloorPlanBodySchema,
    responses: { 201: { body: planBody } },
  }),
  clone: defineEndpoint({
    method: "POST",
    path: `${PLAN_PATH}/clone`,
    params: planParams,
    responses: { 201: { body: planBody } },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: PLAN_PATH,
    params: planParams,
    body: UpdateFloorPlanBodySchema,
    responses: { 200: { body: planBody } },
  }),
  activate: defineEndpoint({
    method: "POST",
    path: `${PLAN_PATH}/activate`,
    params: planParams,
    responses: { 200: { body: planBody } },
  }),
  updateTablePositions: defineEndpoint({
    method: "POST",
    path: `${FLOOR_PLANS_PREFIX}/tables/positions`,
    body: UpdateTablePositionsBodySchema,
    responses: { 200: { body: z.object({ data: z.array(TableSchema) }) } },
  }),
  assignTable: defineEndpoint({
    method: "POST",
    path: `${TABLE_PATH}/assign`,
    params: tableParams,
    body: AssignTableBodySchema,
    responses: { 200: { body: tableBody } },
  }),
  removeTable: defineEndpoint({
    method: "POST",
    path: `${TABLE_PATH}/remove`,
    params: tableParams,
    responses: { 200: { body: tableBody } },
  }),
  delete: defineEndpoint({
    method: "DELETE",
    path: PLAN_PATH,
    params: planParams,
    responses: { 204: { body: null } },
  }),
};
