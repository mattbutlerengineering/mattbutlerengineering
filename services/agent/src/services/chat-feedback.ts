import { z } from "zod";

/**
 * Staff votes on chat answers, saved as the Langfuse `user-feedback` score
 * (#11650). The comment goes to Langfuse only: never log it.
 */

const CHAT_COMMENT_MAX_CHARS = 1000;
const SCORE_NAME = "user-feedback";
const SCORE_TIMEOUT_MS = 5000;

export const chatFeedbackSchema = z.object({
  traceId: z.string().regex(/^[0-9a-f]{32}$/, "traceId is not a trace id."),
  rating: z.enum(["up", "down"], { message: "rating must be up or down." }),
  comment: z
    .string()
    .trim()
    .max(CHAT_COMMENT_MAX_CHARS, `Keep the comment under ${CHAT_COMMENT_MAX_CHARS} characters.`)
    .optional(),
});

export type ChatFeedback = z.infer<typeof chatFeedbackSchema>;

/** A chat vote and the app feedback form share one path; only a vote names a trace. */
export function isChatFeedback(body: unknown): boolean {
  return typeof body === "object" && body !== null && "traceId" in body;
}

/**
 * Writes the vote. The score id comes from the trace id, so a changed vote
 * updates the same score. Writes nothing without Langfuse keys; throws when
 * Langfuse does not accept the score.
 */
export async function writeUserFeedbackScore(feedback: ChatFeedback): Promise<void> {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  if (!publicKey || !secretKey) return;

  const base = (process.env.LANGFUSE_BASEURL ?? "https://cloud.langfuse.com").replace(/\/$/, "");
  const res = await fetch(`${base}/api/public/scores`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: `${SCORE_NAME}-${feedback.traceId}`,
      traceId: feedback.traceId,
      name: SCORE_NAME,
      value: feedback.rating === "up" ? 1 : 0,
      dataType: "BOOLEAN",
      // A thumbs up sends "" to clear the old complaint. A bare thumbs down sends
      // none, so a comment already saved stays.
      comment: feedback.rating === "up" ? "" : feedback.comment || undefined,
    }),
    signal: AbortSignal.timeout(SCORE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Langfuse rejected the score: ${res.status}`);
}
