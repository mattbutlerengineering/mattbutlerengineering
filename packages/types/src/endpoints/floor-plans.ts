/**
 * Floor plan management, declared once (#9657): the plans themselves and the
 * table-to-plan routes mounted beside them. A venue is named by the plan, the
 * table or the body, never a query, except the list's optional `venueId` filter.
 *
 * Every error status a handler sends is declared with `problem()`, so
 * an undeclared status fails `tsc` (#10616); those bodies now go through the
 * `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { paginatedResponseSchema } from "../schemas/common.js";
import { FloorPlanSchema, TableSchema } from "../schemas/floor-plan.js";
import {
  AssignTableBodySchema,
  CreateFloorPlanBodySchema,
  ListFloorPlansQuerySchema,
  UpdateFloorPlanBodySchema,
  UpdateTablePositionsBodySchema,
} from "../schemas/reservation-requests.js";
import {
  FloorPlanProposalBodySchema,
  FloorPlanProposalConflictSchema,
  FloorPlanProposalResultSchema,
} from "../schemas/floor-plan-proposal.js";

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
    responses: { 200: { body: paginatedResponseSchema(FloorPlanSchema) }, 401: problem() },
  }),
  getActiveForVenue: defineEndpoint({
    method: "GET",
    path: `${FLOOR_PLANS_PREFIX}/venue/:venueId/active`,
    params: z.object({ venueId: z.string() }),
    responses: { 200: { body: planBody }, 404: problem() },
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
    responses: { 201: { body: planBody }, 404: problem() },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: PLAN_PATH,
    params: planParams,
    body: UpdateFloorPlanBodySchema,
    responses: { 200: { body: planBody }, 404: problem() },
  }),
  activate: defineEndpoint({
    method: "POST",
    path: `${PLAN_PATH}/activate`,
    params: planParams,
    responses: { 200: { body: planBody }, 404: problem(), 409: problem() },
  }),
  updateTablePositions: defineEndpoint({
    method: "POST",
    path: `${FLOOR_PLANS_PREFIX}/tables/positions`,
    body: UpdateTablePositionsBodySchema,
    responses: { 200: { body: z.object({ data: z.array(TableSchema) }) }, 403: problem() },
  }),
  assignTable: defineEndpoint({
    method: "POST",
    path: `${TABLE_PATH}/assign`,
    params: tableParams,
    body: AssignTableBodySchema,
    responses: { 200: { body: tableBody }, 404: problem() },
  }),
  removeTable: defineEndpoint({
    method: "POST",
    path: `${TABLE_PATH}/remove`,
    params: tableParams,
    responses: { 200: { body: tableBody }, 404: problem() },
  }),
  proposal: defineEndpoint({
    method: "POST",
    path: `${PLAN_PATH}/proposal`,
    params: planParams,
    body: FloorPlanProposalBodySchema,
    responses: {
      200: { body: FloorPlanProposalResultSchema },
      400: problem("A bad row, a table name already in use, or too many rows"),
      404: problem(),
      409: {
        description: "`blocked` or `stale`: nothing was written",
        body: FloorPlanProposalConflictSchema,
      },
    },
  }),
  delete: defineEndpoint({
    method: "DELETE",
    path: PLAN_PATH,
    params: planParams,
    responses: { 204: { body: null }, 404: problem(), 409: problem() },
  }),
};
