/**
 * Durable Postgres job queue health summary (#13681). Counts only: never a job
 * payload, error message, job key, reservation id, or any guest PII. Mounted
 * beside the booking metrics under the reservations prefix.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { RESERVATIONS_PREFIX } from "./reservations.js";

export const JOB_QUEUE_HEALTH_PATH = `${RESERVATIONS_PREFIX}/metrics/jobs`;

export const JobQueueHealthQuerySchema = z.object({
  venueId: z.string().optional().describe("Venue ID"),
});

export const JobQueueHealthMetricsSchema = z.object({
  venueId: z.string(),
  pending: z.number().int().nonnegative(),
  processing: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
});

export type JobQueueHealthMetrics = z.infer<typeof JobQueueHealthMetricsSchema>;

export const jobQueueHealthEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: JOB_QUEUE_HEALTH_PATH,
    query: JobQueueHealthQuerySchema,
    responses: {
      200: {
        description: "Counts-only job queue health summary",
        body: z.object({ data: JobQueueHealthMetricsSchema }),
      },
      400: problem("Missing or invalid query parameters"),
      401: problem("Authentication required"),
      403: problem("No access to the requested venue"),
    },
  }),
};
