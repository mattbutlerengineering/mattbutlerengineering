import { z } from "zod";
import { captureUserFeedback, isSentryActive } from "@mbe/sentry/node";

const FEEDBACK_MESSAGE_MIN = 10;
const FEEDBACK_MESSAGE_MAX = 2000;

export const feedbackBodySchema = z.object({
  type: z.enum(["bug", "idea", "other"], { message: "Choose bug, idea or other." }),
  message: z
    .string({ message: "Tell us what happened." })
    .trim()
    .min(FEEDBACK_MESSAGE_MIN, `Please write at least ${FEEDBACK_MESSAGE_MIN} characters.`)
    .max(FEEDBACK_MESSAGE_MAX, `Please keep it under ${FEEDBACK_MESSAGE_MAX} characters.`),
  email: z
    .string()
    .trim()
    .max(254, "That email address is too long.")
    .email("Enter a valid email address, or leave it blank.")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  context: z.object({
    app: z.string().trim().max(40),
    route: z.string().trim().max(200),
    viewport: z.string().trim().max(20),
    version: z.string().trim().max(80),
  }),
});

export type FeedbackBody = z.infer<typeof feedbackBodySchema>;

/** What the Sentry sink receives: free text plus low-cardinality tags. */
export interface FeedbackReport {
  readonly message: string;
  readonly email: string | undefined;
  readonly tags: Readonly<Record<string, string>>;
}

export function buildFeedbackReport(feedback: FeedbackBody, userId: string): FeedbackReport {
  const { context } = feedback;
  return {
    message: feedback.message,
    email: feedback.email,
    tags: {
      feedbackType: feedback.type,
      app: context.app,
      route: context.route,
      viewport: context.viewport,
      version: context.version,
      userId,
    },
  };
}

/**
 * Feedback goes to Sentry (a User Feedback event) so no GitHub token is needed;
 * `/sentry-triage` turns events into issues. Available only once Sentry is
 * initialised (SENTRY_DSN set), otherwise the event would be silently dropped.
 */
export function isFeedbackConfigured(): boolean {
  return isSentryActive();
}

export function sendFeedbackToSentry(report: FeedbackReport): void {
  captureUserFeedback(report);
}
