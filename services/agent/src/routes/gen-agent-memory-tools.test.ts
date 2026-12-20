import { describe, it, expect } from "vitest";
import { createMemoryAgentMemoryRepository } from "../services/agent-memory-repository.js";
import { createMemoryTools, memoryEventOfResult } from "./gen-agent-memory-tools.js";

describe("gen-agent-memory-tools (#12055, #12855)", () => {
  it("saves a note and emits a memory_updated event", async () => {
    const repo = createMemoryAgentMemoryRepository();
    const tools = createMemoryTools({ userId: "u1", venueId: "v1", repository: repo });
    const result = await tools.save_memory_note?.execute?.(
      { content: "Hold booth 4 for chef tasting" } as never,
      {} as never
    );
    expect(memoryEventOfResult("save_memory_note", result)).toEqual({
      type: "memory_updated",
      id: expect.any(String),
      content: "Hold booth 4 for chef tasting",
    });
  });

  it("refuses writes in incognito mode or without venue context", async () => {
    const repo = createMemoryAgentMemoryRepository();
    const incognitoTools = createMemoryTools({
      userId: "u1",
      venueId: "v1",
      incognito: true,
      repository: repo,
    });
    const r1 = await incognitoTools.save_memory_note?.execute?.(
      { content: "Secret" } as never,
      {} as never
    );
    expect(r1).toEqual({ error: expect.stringContaining("incognito") });
    expect(memoryEventOfResult("save_memory_note", r1)).toBeUndefined();

    const noVenueTools = createMemoryTools({ userId: "u1", repository: repo });
    const r2 = await noVenueTools.save_memory_note?.execute?.(
      { content: "Note" } as never,
      {} as never
    );
    expect(r2).toEqual({ error: expect.stringContaining("venue") });
  });
});
