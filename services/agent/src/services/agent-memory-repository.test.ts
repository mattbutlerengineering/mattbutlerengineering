import { describe, it, expect } from "vitest";
import {
  createMemoryAgentMemoryRepository,
  MAX_MEMORY_CONTENT_CHARS,
  MAX_MEMORY_NOTES_PER_SCOPE,
} from "./agent-memory-repository.js";
import { createMemoryTools, memoryEventOfResult } from "../routes/gen-agent-memory-tools.js";

describe("agentMemoryRepository", () => {
  it("scopes notes strictly to (userId, venueId) and supports CRUD", async () => {
    const repo = createMemoryAgentMemoryRepository();
    const created = await repo.create("u1", "v1", "  Prefer patio tables for VIPs  ");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.note.content).toBe("Prefer patio tables for VIPs");

    expect(await repo.list("u1", "v1")).toHaveLength(1);
    expect(await repo.list("u2", "v1")).toHaveLength(0);
    expect(await repo.list("u1", "v2")).toHaveLength(0);

    // Cross-user and cross-venue update/delete fail closed
    expect(await repo.update("u2", "v1", created.note.id, "Hijacked")).toBeNull();
    expect(await repo.delete("u1", "v2", created.note.id)).toBe(false);

    const updated = await repo.update("u1", "v1", created.note.id, "Use booth 4 for VIPs");
    expect(updated?.content).toBe("Use booth 4 for VIPs");

    expect(await repo.delete("u1", "v1", created.note.id)).toBe(true);
    expect(await repo.list("u1", "v1")).toEqual([]);
  });

  it("enforces MAX_MEMORY_NOTES_PER_SCOPE and MAX_MEMORY_CONTENT_CHARS", async () => {
    const repo = createMemoryAgentMemoryRepository();
    const long = await repo.create("u1", "v1", "a".repeat(MAX_MEMORY_CONTENT_CHARS + 50));
    expect(long.ok).toBe(true);
    if (long.ok) {
      expect(long.note.content.length).toBe(MAX_MEMORY_CONTENT_CHARS);
    }

    for (let i = 1; i < MAX_MEMORY_NOTES_PER_SCOPE; i++) {
      const r = await repo.create("u1", "v1", `Note ${i}`);
      expect(r.ok).toBe(true);
    }
    const over = await repo.create("u1", "v1", "Overflow");
    expect(over).toEqual({ ok: false, error: "limit_reached" });
  });
});

describe("save_memory_note tool", () => {
  it("saves a note and produces a memory_updated stream event", async () => {
    const repo = createMemoryAgentMemoryRepository();
    const tools = createMemoryTools({ userId: "u1", venueId: "v1", repository: repo });
    const result = await tools.save_memory_note?.execute?.(
      { content: "Hold table 12 for chef tasting" } as never,
      {} as never
    );
    const event = memoryEventOfResult("save_memory_note", result);
    expect(event).toEqual({
      type: "memory_updated",
      id: expect.any(String),
      content: "Hold table 12 for chef tasting",
    });
    expect(await repo.list("u1", "v1")).toHaveLength(1);
  });

  it("refuses to write while incognito is enabled", async () => {
    const repo = createMemoryAgentMemoryRepository();
    const tools = createMemoryTools({
      userId: "u1",
      venueId: "v1",
      incognito: true,
      repository: repo,
    });
    const result = await tools.save_memory_note?.execute?.(
      { content: "Secret" } as never,
      {} as never
    );
    expect(result).toEqual({ error: expect.stringContaining("incognito") });
    expect(memoryEventOfResult("save_memory_note", result)).toBeUndefined();
    expect(await repo.list("u1", "v1")).toHaveLength(0);
  });
});
