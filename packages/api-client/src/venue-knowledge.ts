import type { ApiClient } from "./client.js";

export type VenueKnowledgeAudience = "guest_public" | "staff_only";
export type VenueKnowledgeCategory = "policy" | "faq" | "menu_note" | "playbook";

export interface VenueKnowledgeEntry {
  readonly id: string;
  readonly venueId: string;
  readonly audience: VenueKnowledgeAudience;
  readonly category: VenueKnowledgeCategory;
  readonly title: string;
  readonly content: string;
  readonly pinned: boolean;
  readonly createdBySub: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ListVenueKnowledgeParams {
  readonly audience?: VenueKnowledgeAudience;
  readonly category?: VenueKnowledgeCategory;
  readonly q?: string;
  readonly limit?: number;
}

export interface CreateVenueKnowledgeRequest {
  readonly venueId: string;
  readonly audience: VenueKnowledgeAudience;
  readonly category: VenueKnowledgeCategory;
  readonly title: string;
  readonly content: string;
  readonly pinned?: boolean;
}

export interface UpdateVenueKnowledgeRequest {
  readonly audience?: VenueKnowledgeAudience;
  readonly category?: VenueKnowledgeCategory;
  readonly title?: string;
  readonly content?: string;
  readonly pinned?: boolean;
}

const API_PREFIX = "/api";
const KNOWLEDGE_PATH = `${API_PREFIX}/gen/knowledge`;

/** Shared Venue Knowledge Base entries served by agent-api (#12946). Venue-scoped with RLS. */
export class VenueKnowledgeClient {
  constructor(private client: ApiClient) {}

  list(venueId: string, params?: ListVenueKnowledgeParams): Promise<VenueKnowledgeEntry[]> {
    const query: Record<string, string | number | undefined> = { venueId };
    if (params?.audience) query.audience = params.audience;
    if (params?.category) query.category = params.category;
    if (params?.q) query.q = params.q;
    if (params?.limit !== undefined) query.limit = params.limit;
    return this.client.getOne<VenueKnowledgeEntry[]>(KNOWLEDGE_PATH, query);
  }

  create(data: CreateVenueKnowledgeRequest): Promise<VenueKnowledgeEntry> {
    return this.client.postOne<VenueKnowledgeEntry>(KNOWLEDGE_PATH, data);
  }

  update(
    venueId: string,
    id: string,
    data: UpdateVenueKnowledgeRequest
  ): Promise<VenueKnowledgeEntry> {
    return this.client.patchOne<VenueKnowledgeEntry>(
      `${KNOWLEDGE_PATH}/${encodeURIComponent(id)}?venueId=${encodeURIComponent(venueId)}`,
      data
    );
  }

  delete(venueId: string, id: string): Promise<void> {
    return this.client.delete(
      `${KNOWLEDGE_PATH}/${encodeURIComponent(id)}?venueId=${encodeURIComponent(venueId)}`
    );
  }
}
