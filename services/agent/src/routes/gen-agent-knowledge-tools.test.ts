import { describe, it, expect } from "vitest";
import { createMemoryVenueKnowledgeRepository } from "../services/venue-knowledge.js";
import { createKnowledgeTools } from "./gen-agent-knowledge-tools.js";
import { UNTRUSTED_NOTICE, unwrapMcpResult } from "../lib/mcp-result.js";

describe("gen-agent-knowledge-tools (#12946)", () => {
  it("searches venue knowledge and wraps passages in mcpResult boundary fences", async () => {
    const repo = createMemoryVenueKnowledgeRepository();
    await repo.create("venue-a", "user-1", {
      audience: "guest_public",
      category: "policy",
      title: "Patio dogs",
      content: "Leashed dogs welcome on the patio.",
    });
    await repo.create("venue-b", "user-2", {
      audience: "guest_public",
      category: "policy",
      title: "Patio dogs at B",
      content: "Venue B secret patio rule.",
    });

    const tools = createKnowledgeTools({ venueId: "venue-a", repository: repo });
    const exec = (
      tools.search_venue_knowledge as unknown as {
        execute: (args: { query: string }) => Promise<{ count: number; knowledge: string }>;
      }
    ).execute;

    const result = await exec({ query: "patio dogs" });
    expect(result.count).toBe(1);
    expect(result.knowledge.startsWith(UNTRUSTED_NOTICE)).toBe(true);
    const data = unwrapMcpResult(result.knowledge) as {
      passages: Array<{ title: string; content: string }>;
    };
    expect(data.passages).toHaveLength(1);
    expect(data.passages[0]!.title).toBe("Patio dogs");
    expect(result.knowledge).not.toContain("Venue B");
  });

  it("refuses cleanly when no venue is selected", async () => {
    const repo = createMemoryVenueKnowledgeRepository();
    const tools = createKnowledgeTools({ repository: repo });
    const exec = (
      tools.search_venue_knowledge as unknown as {
        execute: (args: { query: string }) => Promise<{ error?: string }>;
      }
    ).execute;

    expect(await exec({ query: "parking" })).toEqual({
      error: "Pick a venue before searching venue knowledge.",
    });
  });
});
