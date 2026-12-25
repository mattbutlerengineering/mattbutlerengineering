/**
 * Post-visit guest feedback (Durable Lifecycle & Recovery Desk [4/8], #13683).
 * Unauthenticated; the HMAC feedback token in the path is the capability.
 * The GET response carries zero guest PII: venue name/slug, visit date and
 * whether feedback was already submitted.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";

export const PUBLIC_FEEDBACK_PATH = "/public/v1/feedback/:token";

export const GUEST_FEEDBACK_COMMENT_MAX = 2000;
export const GUEST_FEEDBACK_TAG_MAX = 10;

export const GuestFeedbackSubmitSchema = z.object({
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.string().min(1).max(40)).max(GUEST_FEEDBACK_TAG_MAX).optional(),
  comment: z.string().max(GUEST_FEEDBACK_COMMENT_MAX).optional(),
});
export type GuestFeedbackSubmit = z.infer<typeof GuestFeedbackSubmitSchema>;

export const GuestFeedbackContextSchema = z.object({
  venueName: z.string(),
  venueSlug: z.string(),
  visitDate: z.string(),
  submitted: z.boolean(),
});
export type GuestFeedbackContext = z.infer<typeof GuestFeedbackContextSchema>;

const params = z.object({ token: z.string() });

export const publicFeedbackEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: PUBLIC_FEEDBACK_PATH,
    params,
    responses: {
      200: { body: z.object({ data: GuestFeedbackContextSchema }) },
      401: problem(),
      404: problem(),
      429: problem(),
    },
  }),
  submit: defineEndpoint({
    method: "POST",
    path: PUBLIC_FEEDBACK_PATH,
    params,
    body: GuestFeedbackSubmitSchema,
    responses: {
      201: { body: z.object({ data: z.object({ submitted: z.literal(true) }) }) },
      400: problem(),
      401: problem(),
      404: problem(),
      409: problem(),
      429: problem(),
    },
  }),
};
