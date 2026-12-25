/**
 * Counts-only scheduled job queue health summary (#13681).
 * Aggregate status counts only — never payloads, errors, job keys, or PII.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { RESERVATIONS_PREFIX } from "./reservations.js";

const JOB_QUEUE_HEALTH_PATH = `${RESERVATIONS_PREFIX}/metrics/job-queue` as const;

const JobQueueHealthQuerySchema = z.object({
  venueId: z.string().describe("Venue ID"),
});

const JobQueueHealthSummarySchema = z.object({
  venueId: z.string(),
  pending: z.number().int().nonnegative(),
  processing: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
});

export type JobQueueHealthSummary = z.infer<typeof JobQueueHealthSummarySchema>;

export const jobQueueHealthEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: JOB_QUEUE_HEALTH_PATH,
    query: JobQueueHealthQuerySchema,
    responses: {
      200: {
        description: "Counts-only scheduled job queue health summary (zero payloads, zero PII)",
        body: z.object({ data: JobQueueHealthSummarySchema }),
      },
      400: problem("Missing venueId"),
      401: problem("Authentication required"),
      403: problem("No access to the requested venue"),
    },
  }),
};
