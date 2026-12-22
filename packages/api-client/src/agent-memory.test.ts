import { describe, it, expect, vi } from "vitest";
import { AgentMemoryClient, type AgentMemoryNote } from "./agent-memory.js";
import type { ApiClient } from "./client.js";

const NOTE: AgentMemoryNote = {
  id: "mem_1",
  venueId: "v1",
  content: "Seat VIPs at booth 4",
  createdAt: "2026-12-19T18:00:00.000Z",
  updatedAt: "2026-12-19T18:00:00.000Z",
};

describe("AgentMemoryClient", () => {
  it("delegates list, create, update, and delete with venue scoping", async () => {
    const mockClient = {
      getOne: vi.fn().mockResolvedValue([NOTE]),
      postOne: vi.fn().mockResolvedValue(NOTE),
      patchOne: vi.fn().mockResolvedValue({ ...NOTE, content: "Updated" }),
      delete: vi.fn().mockResolvedValue(undefined),
    } as unknown as ApiClient;

    const client = new AgentMemoryClient(mockClient);
    expect(await client.list("v1")).toEqual([NOTE]);
    expect(mockClient.getOne).toHaveBeenCalledWith("/api/gen/memory", { venueId: "v1" });

    expect(await client.create("v1", "Seat VIPs at booth 4")).toEqual(NOTE);
    expect(mockClient.postOne).toHaveBeenCalledWith("/api/gen/memory", {
      venueId: "v1",
      content: "Seat VIPs at booth 4",
    });

    expect(await client.update("v1", "mem_1", "Updated")).toEqual({ ...NOTE, content: "Updated" });
    expect(mockClient.patchOne).toHaveBeenCalledWith("/api/gen/memory/mem_1?venueId=v1", {
      content: "Updated",
    });

    await client.delete("v1", "mem_1");
    expect(mockClient.delete).toHaveBeenCalledWith("/api/gen/memory/mem_1?venueId=v1");
  });
});
