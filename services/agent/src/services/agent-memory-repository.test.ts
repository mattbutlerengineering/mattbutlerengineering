import { describe, it, expect, vi, beforeEach } from "vitest";

const txMock = vi.hoisted(() => ({
  $executeRaw: vi.fn().mockResolvedValue(1),
  agentMemoryNote: {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn(),
    updateMany: vi.fn(),
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(async (fn: (tx: typeof txMock) => unknown) => fn(txMock)),
  agentMemoryNote: txMock.agentMemoryNote,
}));

vi.mock("./database.js", () => ({ prisma: prismaMock }));

import {
  createMemoryAgentMemoryRepository,
  prismaAgentMemoryRepository,
  MAX_MEMORY_CONTENT_CHARS,
  MAX_MEMORY_NOTES_PER_SCOPE,
} from "./agent-memory-repository.js";
import { createMemoryTools, memoryEventOfResult } from "../routes/gen-agent-memory-tools.js";

beforeEach(() => {
  vi.clearAllMocks();
});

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

describe("prismaAgentMemoryRepository", () => {
  it("acquires a scoped advisory lock inside a transaction before counting and creating", async () => {
    const callOrder: string[] = [];
    txMock.$executeRaw.mockImplementationOnce(async () => {
      callOrder.push("lock");
      return 1;
    });
    txMock.agentMemoryNote.count.mockImplementationOnce(async () => {
      callOrder.push("count");
      return 0;
    });
    txMock.agentMemoryNote.create.mockImplementationOnce(async () => {
      callOrder.push("create");
      return {
        id: "mem-1",
        venueId: "v1",
        scope: "personal",
        content: "VIP prefers booth 4",
        createdAt: new Date("2026-12-20T00:00:00Z"),
        updatedAt: new Date("2026-12-20T00:00:00Z"),
      };
    });

    const result = await prismaAgentMemoryRepository.create("u1", "v1", "VIP prefers booth 4");

    expect(result.ok).toBe(true);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    const [lockSql, lockKey] = txMock.$executeRaw.mock.calls[0] as [TemplateStringsArray, string];
    expect(lockSql.join("?")).toContain("pg_advisory_xact_lock");
    expect(lockKey).toBe("agent_memory:v1:u1");
    expect(callOrder).toEqual(["lock", "count", "create"]);
  });

  it("returns limit_reached without creating when count hits MAX_MEMORY_NOTES_PER_SCOPE", async () => {
    txMock.agentMemoryNote.count.mockResolvedValueOnce(MAX_MEMORY_NOTES_PER_SCOPE);

    const result = await prismaAgentMemoryRepository.create("u1", "v1", "Overflow note");

    expect(result).toEqual({ ok: false, error: "limit_reached" });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(txMock.agentMemoryNote.create).not.toHaveBeenCalled();
  });

  it("returns empty without opening a transaction for whitespace-only content", async () => {
    const result = await prismaAgentMemoryRepository.create("u1", "v1", "   ");

    expect(result).toEqual({ ok: false, error: "empty" });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.$executeRaw).not.toHaveBeenCalled();
  });
});
