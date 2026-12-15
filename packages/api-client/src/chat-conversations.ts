import type { ApiClient } from "./client.js";

export type ChatProposalState = "pending" | "confirmed" | "cancelled" | "unconfirmed";

export interface ChatConversationSummary {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
}

export interface StoredChatMessage {
  readonly position: number;
  readonly idempotencyKey: string;
  readonly role: string;
  readonly content: string;
  readonly toolState: unknown;
  readonly proposalState: ChatProposalState | null;
  readonly createdAt: string;
}

export interface StoredChatConversation {
  readonly id: string;
  readonly title: string;
  readonly messages: StoredChatMessage[];
}

export interface PutChatMessageRequest {
  readonly venueId: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly toolState?: unknown;
  readonly proposalState?: "pending";
}

export interface SetChatProposalRequest {
  readonly venueId: string;
  readonly state: Exclude<ChatProposalState, "pending">;
}

/** Saved chat threads, served by agent-api under the gen prefix (#12061). Author-only. */
const API_PREFIX = "/api";
const CONVERSATIONS_PATH = `${API_PREFIX}/gen/conversations`;

export class ChatConversationsClient {
  constructor(private client: ApiClient) {}

  /** The caller's conversations at a venue, newest first. */
  list(venueId: string, opts: { limit?: number; cursor?: string } = {}) {
    return this.client.getOne<ChatConversationSummary[]>(CONVERSATIONS_PATH, {
      venueId,
      ...(opts.cursor ? { cursor: opts.cursor } : {}),
      ...(opts.limit === undefined ? {} : { limit: opts.limit }),
    });
  }

  create(venueId: string): Promise<{ readonly id: string }> {
    return this.client.postOne<{ id: string }>(CONVERSATIONS_PATH, { venueId });
  }

  /** The latest page, or the page before position `before`. */
  get(
    id: string,
    venueId: string,
    opts: { before?: number; limit?: number } = {}
  ): Promise<StoredChatConversation> {
    return this.client.getOne<StoredChatConversation>(`${CONVERSATIONS_PATH}/${id}`, {
      venueId,
      ...(opts.before === undefined ? {} : { before: opts.before }),
      ...(opts.limit === undefined ? {} : { limit: opts.limit }),
    });
  }

  /** Idempotent by `key`: putting the same key again stores one message. */
  async putMessage(id: string, key: string, body: PutChatMessageRequest): Promise<void> {
    await this.client.put(`${CONVERSATIONS_PATH}/${id}/messages/${encodeURIComponent(key)}`, body);
  }

  async setProposal(id: string, key: string, body: SetChatProposalRequest): Promise<void> {
    await this.client.patch(
      `${CONVERSATIONS_PATH}/${id}/messages/${encodeURIComponent(key)}/proposal`,
      body
    );
  }

  async remove(id: string, venueId: string): Promise<void> {
    await this.client.delete(`${CONVERSATIONS_PATH}/${id}?venueId=${encodeURIComponent(venueId)}`);
  }
}
