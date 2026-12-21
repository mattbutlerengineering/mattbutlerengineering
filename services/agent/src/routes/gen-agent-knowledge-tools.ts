/**
 * Read-only venue knowledge search tool for staff chat (#12946).
 * Queries the venue's shared Knowledge Base (RLS-scoped Postgres tsvector + lexical fallback)
 * and returns retrieved passages wrapped in `mcpResult` untrusted-data boundary fences.
 */
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import {
  VENUE_KNOWLEDGE_CATEGORIES,
  prismaVenueKnowledgeRepository,
  searchVenueKnowledgePassages,
  type VenueKnowledgeRepository,
} from "../services/venue-knowledge.js";

export const KNOWLEDGE_TOOL_NAMES = ["search_venue_knowledge"] as const;

export interface CreateKnowledgeToolsOptions {
  readonly venueId?: string | undefined;
  readonly repository?: VenueKnowledgeRepository | undefined;
}

export function createKnowledgeTools(options: CreateKnowledgeToolsOptions = {}): ToolSet {
  const repo = options.repository ?? prismaVenueKnowledgeRepository;
  return {
    search_venue_knowledge: tool({
      description:
        "Search the venue's shared knowledge base (house policies, FAQs, dietary/menu notes, shift playbooks).",
      inputSchema: z.object({
        query: z.string().min(1).max(200).describe("Topic or keywords to look up"),
        category: z.enum(VENUE_KNOWLEDGE_CATEGORIES).optional().describe("Optional category"),
        limit: z.number().int().min(1).max(10).optional().describe("Max passages (default 5)"),
      }),
      execute: async ({ query, category, limit }) => {
        if (!options.venueId) {
          return { error: "Pick a venue before searching venue knowledge." };
        }
        const { passages, fenced } = await searchVenueKnowledgePassages(repo, {
          venueId: options.venueId,
          query,
          category,
          limit,
        });
        return {
          count: passages.length,
          knowledge: fenced.content[0]?.text ?? "",
        };
      },
    }),
  };
}
