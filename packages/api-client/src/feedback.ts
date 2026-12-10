import type { ApiClient } from "./client.js";

export type FeedbackType = "bug" | "idea" | "other";

export interface FeedbackContext {
  readonly app: string;
  readonly route: string;
  readonly viewport: string;
  readonly version: string;
}

export interface SubmitFeedbackRequest {
  readonly type: FeedbackType;
  readonly message: string;
  readonly email?: string;
  readonly context: FeedbackContext;
}

export interface SubmittedFeedback {
  readonly accepted: boolean;
}

/** A thumbs up or down on one chat answer, named by that turn's trace id. */
export interface ChatReplyRating {
  readonly traceId: string;
  readonly rating: "up" | "down";
  readonly comment?: string;
}

/**
 * Served by agent-api under the gen prefix, which the DigitalOcean ingress
 * already routes to it. The server forwards feedback to Sentry; this client
 * holds no credential.
 */
const API_PREFIX = "/api";
const FEEDBACK_PATH = `${API_PREFIX}/gen/feedback`;

export class FeedbackClient {
  constructor(private client: ApiClient) {}

  submit(request: SubmitFeedbackRequest): Promise<SubmittedFeedback> {
    return this.client.postOne<SubmittedFeedback>(FEEDBACK_PATH, request);
  }

  /** Answers 204. Voting again on the same trace id changes the vote. */
  async rateChatReply(vote: ChatReplyRating): Promise<void> {
    await this.client.post(FEEDBACK_PATH, vote);
  }

  /** False when the server has no Sentry client, so the UI can hide the control. */
  async isAvailable(): Promise<boolean> {
    const status = await this.client.getOne<{ available: boolean }>(`${FEEDBACK_PATH}/status`);
    return status.available;
  }
}
