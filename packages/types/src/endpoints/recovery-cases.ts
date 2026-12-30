/**
 * Recovery cases — staff-facing Remedy Desk (Durable Lifecycle & Recovery Desk
 * [6/8], #13685). Every route names its venue in the query (`?venueId=`) and
 * runs through `venueScoped({ venue: "query" })` for ADR-020 access + ADR-026
 * RLS context.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  CreateRecoveryCaseBodySchema,
  GuestNoteSchema,
  RecoveryCaseListQuerySchema,
  RecoveryCaseSchema,
  RecoveryCaseVenueQuerySchema,
  UpdateRecoveryCaseBodySchema,
} from "../schemas/recovery-case.js";

const API_ROOT = "/api";
export const RECOVERY_CASES_PREFIX = `${API_ROOT}/v1/recovery-cases`;

const CASE_PATH = `${RECOVERY_CASES_PREFIX}/:id` as const;
const caseParams = z.object({ id: z.string().min(1) });
const caseBody = z.object({ data: RecoveryCaseSchema });

export const recoveryCaseEndpoints = {
  list: defineEndpoint({
    method: "GET",
    path: RECOVERY_CASES_PREFIX,
    query: RecoveryCaseListQuerySchema,
    responses: {
      200: { body: z.object({ data: z.array(RecoveryCaseSchema) }) },
      400: problem(),
      401: problem(),
      403: problem(),
    },
  }),
  guestNotes: defineEndpoint({
    method: "GET",
    path: `${RECOVERY_CASES_PREFIX}/guest-notes`,
    query: RecoveryCaseVenueQuerySchema,
    responses: {
      200: { body: z.object({ data: z.array(GuestNoteSchema) }) },
      400: problem(),
      401: problem(),
      403: problem(),
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: CASE_PATH,
    params: caseParams,
    query: RecoveryCaseVenueQuerySchema,
    responses: {
      200: { body: caseBody },
      400: problem(),
      401: problem(),
      403: problem(),
      404: problem(),
    },
  }),
  create: defineEndpoint({
    method: "POST",
    path: RECOVERY_CASES_PREFIX,
    query: RecoveryCaseVenueQuerySchema,
    body: CreateRecoveryCaseBodySchema,
    responses: {
      201: { body: caseBody },
      400: problem(),
      401: problem(),
      403: problem(),
      404: problem(),
    },
  }),
  update: defineEndpoint({
    method: "PATCH",
    path: CASE_PATH,
    params: caseParams,
    query: RecoveryCaseVenueQuerySchema,
    body: UpdateRecoveryCaseBodySchema,
    responses: {
      200: { body: caseBody },
      400: problem(),
      401: problem(),
      403: problem(),
      404: problem(),
      409: problem(),
    },
  }),
};
