/**
 * Anonymous Hospitality demo sessions (ADR-109). Unauthenticated: starting a
 * session mints a sandbox bearer, which reset requires. Analytics takes none.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";

export const PUBLIC_DEMO_SESSIONS_PATH = "/public/v1/demo/sessions";
export const PUBLIC_DEMO_RESET_PATH = "/public/v1/demo/sessions/reset";
export const PUBLIC_DEMO_EVENTS_PATH = "/public/v1/demo/events";

export const DemoSessionSchema = z.object({
  token: z.string(),
  sessionId: z.string(),
  venueId: z.string(),
  slug: z.string(),
  expiresAt: z.string(),
});
export type DemoSession = z.infer<typeof DemoSessionSchema>;

export const DemoEventBodySchema = z.object({
  action: z.string().min(1).max(64),
});

export const publicDemoEndpoints = {
  start: defineEndpoint({
    method: "POST",
    path: PUBLIC_DEMO_SESSIONS_PATH,
    responses: {
      201: { body: z.object({ data: DemoSessionSchema }) },
      429: problem(),
    },
  }),
  reset: defineEndpoint({
    method: "POST",
    path: PUBLIC_DEMO_RESET_PATH,
    responses: {
      200: { body: z.object({ data: DemoSessionSchema }) },
      401: problem(),
      429: problem(),
    },
  }),
  event: defineEndpoint({
    method: "POST",
    path: PUBLIC_DEMO_EVENTS_PATH,
    body: DemoEventBodySchema,
    responses: {
      204: { body: null },
      400: problem(),
      429: problem(),
    },
  }),
};
