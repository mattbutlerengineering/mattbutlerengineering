/**
 * Operator table-combination management (#10483). Every route names its venue
 * in the query (`?venueId=`), mirroring floor-plan-sections.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { TABLES_PREFIX } from "./tables.js";
import {
  CreateTableCombinationRequestSchema,
  TableCombinationSchema,
  TableCombinationVenueQuerySchema,
  UpdateTableCombinationRequestSchema,
} from "../schemas/table-combination.js";

export const TABLE_COMBINATIONS_PREFIX = `${TABLES_PREFIX.slice(0, -"/tables".length)}/table-combinations`;

const COMBINATION_PATH = `${TABLE_COMBINATIONS_PREFIX}/:combinationId` as const;
const combinationIdParams = z.object({ combinationId: z.string() });
const combinationBody = z.object({ data: TableCombinationSchema });
const combinationListBody = z.object({ data: z.array(TableCombinationSchema) });

export const tableCombinationEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: TABLE_COMBINATIONS_PREFIX,
    query: TableCombinationVenueQuerySchema,
    responses: { 200: { body: combinationListBody } },
  }),
  create: defineEndpoint({
    method: "POST",
    path: TABLE_COMBINATIONS_PREFIX,
    query: TableCombinationVenueQuerySchema,
    body: CreateTableCombinationRequestSchema,
    responses: { 201: { body: combinationBody }, 400: problem(), 404: problem(), 409: problem() },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: COMBINATION_PATH,
    params: combinationIdParams,
    query: TableCombinationVenueQuerySchema,
    body: UpdateTableCombinationRequestSchema,
    responses: { 200: { body: combinationBody }, 400: problem(), 404: problem(), 409: problem() },
  }),
  delete: defineEndpoint({
    method: "DELETE",
    path: COMBINATION_PATH,
    params: combinationIdParams,
    query: TableCombinationVenueQuerySchema,
    responses: { 204: { body: null }, 404: problem(), 409: problem() },
  }),
};
