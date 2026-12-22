import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiClient } from "./client.js";
import { VenueKnowledgeClient, type VenueKnowledgeEntry } from "./venue-knowledge.js";

const API_PREFIX = "/api";
const KNOWLEDGE_PATH = `${API_PREFIX}/gen/knowledge`;

const ENTRY: VenueKnowledgeEntry = {
  id: "vk_1",
  venueId: "venue-1",
  audience: "guest_public",
  category: "policy",
  title: "Patio dogs",
  content: "Leashed dogs are welcome on the outdoor patio.",
  pinned: true,
  createdBySub: "user-1",
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
};

describe("VenueKnowledgeClient (#12946)", () => {
  const client = {
    getOne: vi.fn(),
    postOne: vi.fn(),
    patchOne: vi.fn(),
    delete: vi.fn(),
  } as unknown as ApiClient;
  const knowledge = new VenueKnowledgeClient(client);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists and searches knowledge entries for a venue", async () => {
    vi.mocked(client.getOne).mockResolvedValueOnce([ENTRY]);
    const res = await knowledge.list("venue-1", { audience: "guest_public", q: "patio" });
    expect(res).toEqual([ENTRY]);
    expect(client.getOne).toHaveBeenCalledWith(KNOWLEDGE_PATH, {
      venueId: "venue-1",
      audience: "guest_public",
      q: "patio",
    });
  });

  it("creates, updates, and deletes entries with encoded ids", async () => {
    vi.mocked(client.postOne).mockResolvedValueOnce(ENTRY);
    vi.mocked(client.patchOne).mockResolvedValueOnce({ ...ENTRY, pinned: false });
    vi.mocked(client.delete).mockResolvedValueOnce(undefined);

    await knowledge.create({
      venueId: "venue-1",
      audience: "guest_public",
      category: "policy",
      title: "Patio dogs",
      content: "Leashed dogs are welcome on the outdoor patio.",
      pinned: true,
    });
    expect(client.postOne).toHaveBeenCalledWith(KNOWLEDGE_PATH, {
      venueId: "venue-1",
      audience: "guest_public",
      category: "policy",
      title: "Patio dogs",
      content: "Leashed dogs are welcome on the outdoor patio.",
      pinned: true,
    });

    await knowledge.update("venue-1", "vk_1", { pinned: false });
    expect(client.patchOne).toHaveBeenCalledWith(`${KNOWLEDGE_PATH}/vk_1?venueId=venue-1`, {
      pinned: false,
    });

    await knowledge.delete("venue-1", "vk_1");
    expect(client.delete).toHaveBeenCalledWith(`${KNOWLEDGE_PATH}/vk_1?venueId=venue-1`);
  });
});
