import type { ApiClient } from "./client.js";

export interface AgentMemoryNote {
  readonly id: string;
  readonly venueId: string;
  readonly content: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const API_PREFIX = "/api";
const MEMORY_PATH = `${API_PREFIX}/gen/memory`;

/** Staff chat memory notes served by agent-api (#12055, #12855). Author- and venue-scoped. */
export class AgentMemoryClient {
  constructor(private client: ApiClient) {}

  list(venueId: string): Promise<AgentMemoryNote[]> {
    return this.client.getOne<AgentMemoryNote[]>(MEMORY_PATH, { venueId });
  }

  create(venueId: string, content: string): Promise<AgentMemoryNote> {
    return this.client.postOne<AgentMemoryNote>(MEMORY_PATH, { venueId, content });
  }

  update(venueId: string, id: string, content: string): Promise<AgentMemoryNote> {
    return this.client.patchOne<AgentMemoryNote>(
      `${MEMORY_PATH}/${encodeURIComponent(id)}?venueId=${encodeURIComponent(venueId)}`,
      { content }
    );
  }

  delete(venueId: string, id: string): Promise<void> {
    return this.client.delete(
      `${MEMORY_PATH}/${encodeURIComponent(id)}?venueId=${encodeURIComponent(venueId)}`
    );
  }
}
