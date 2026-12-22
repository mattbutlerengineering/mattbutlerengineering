import type { ApiClient } from "./client.js";

export type ChatHandoffStatus = "open" | "claimed" | "resolved";

export interface ChatHandoff {
  readonly id: string;
  readonly venueId: string;
  readonly fromUserId: string;
  readonly toUserId: string | null;
  readonly toLabel: string | null;
  readonly reason: string;
  readonly summary: string;
  readonly suggestedNextStep: string;
  readonly note: string | null;
  readonly pendingActions: readonly string[];
  readonly status: ChatHandoffStatus;
  readonly claimedByUserId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateChatHandoffRequest {
  readonly venueId: string;
  readonly recipientId?: string | null;
  readonly recipientLabel?: string | null;
  readonly reason: string;
  readonly summary: string;
  readonly suggestedNextStep: string;
  readonly note?: string | null;
  readonly pendingActions?: readonly string[];
}

const API_PREFIX = "/api";
const HANDOFFS_PATH = `${API_PREFIX}/gen/handoffs`;

/** Staff-to-staff chat handoffs served by agent-api (#12606, #12857). */
export class ChatHandoffsClient {
  constructor(private client: ApiClient) {}

  list(venueId: string, status?: ChatHandoffStatus): Promise<ChatHandoff[]> {
    return this.client.getOne<ChatHandoff[]>(HANDOFFS_PATH, {
      venueId,
      ...(status ? { status } : {}),
    });
  }

  create(request: CreateChatHandoffRequest): Promise<ChatHandoff> {
    return this.client.postOne<ChatHandoff>(HANDOFFS_PATH, request);
  }

  claim(venueId: string, id: string): Promise<ChatHandoff> {
    return this.client.patchOne<ChatHandoff>(
      `${HANDOFFS_PATH}/${encodeURIComponent(id)}?venueId=${encodeURIComponent(venueId)}`,
      { action: "claim" }
    );
  }

  resolve(venueId: string, id: string): Promise<ChatHandoff> {
    return this.client.patchOne<ChatHandoff>(
      `${HANDOFFS_PATH}/${encodeURIComponent(id)}?venueId=${encodeURIComponent(venueId)}`,
      { action: "resolve" }
    );
  }
}
