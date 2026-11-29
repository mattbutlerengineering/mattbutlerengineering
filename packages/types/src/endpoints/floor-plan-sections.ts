/**
 * Operator floor-plan section management, declared once (#9657). Every route
 * names its venue in the query (`?venueId=`).
 *
 * No error status is declared: the routes declared none, so their problem
 * bodies are sent as written rather than through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint } from "./define.js";
import { TableSchema } from "../schemas/floor-plan.js";
import {
  AssignSectionTablesRequestSchema,
  CreateFloorPlanSectionRequestSchema,
  FloorPlanSectionListQuerySchema,
  FloorPlanSectionSchema,
  FloorPlanSectionVenueQuerySchema,
  ReorderFloorPlanSectionsRequestSchema,
  UpdateFloorPlanSectionRequestSchema,
} from "../schemas/floor-plan-section.js";

export const FLOOR_PLAN_SECTIONS_PREFIX = "/api/v1/floor-plan-sections";

const SECTION_PATH = `${FLOOR_PLAN_SECTIONS_PREFIX}/:sectionId` as const;
const sectionIdParams = z.object({ sectionId: z.string() });
const sectionBody = z.object({ data: FloorPlanSectionSchema });
const sectionListBody = z.object({ data: z.array(FloorPlanSectionSchema) });

export const floorPlanSectionEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: FLOOR_PLAN_SECTIONS_PREFIX,
    query: FloorPlanSectionListQuerySchema,
    responses: { 200: { body: sectionListBody } },
  }),
  create: defineEndpoint({
    method: "POST",
    path: FLOOR_PLAN_SECTIONS_PREFIX,
    query: FloorPlanSectionVenueQuerySchema,
    body: CreateFloorPlanSectionRequestSchema,
    responses: { 201: { body: sectionBody } },
  }),
  reorder: defineEndpoint({
    method: "PUT",
    path: `${FLOOR_PLAN_SECTIONS_PREFIX}/order`,
    query: FloorPlanSectionVenueQuerySchema,
    body: ReorderFloorPlanSectionsRequestSchema,
    responses: { 200: { body: sectionListBody } },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: SECTION_PATH,
    params: sectionIdParams,
    query: FloorPlanSectionVenueQuerySchema,
    body: UpdateFloorPlanSectionRequestSchema,
    responses: { 200: { body: sectionBody } },
  }),
  delete: defineEndpoint({
    method: "DELETE",
    path: SECTION_PATH,
    params: sectionIdParams,
    query: FloorPlanSectionVenueQuerySchema,
    responses: { 204: { body: null } },
  }),
  assignTables: defineEndpoint({
    method: "PUT",
    path: `${SECTION_PATH}/tables`,
    params: sectionIdParams,
    query: FloorPlanSectionVenueQuerySchema,
    body: AssignSectionTablesRequestSchema,
    responses: { 200: { body: z.object({ data: z.array(TableSchema) }) } },
  }),
};
