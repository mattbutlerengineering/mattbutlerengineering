import { randomUUID } from "node:crypto";
import { prisma } from "./database.js";

/** Maximum saved memory notes per (userId, venueId) scope (#12055, #12855). */
export const MAX_MEMORY_NOTES_PER_SCOPE = 50;
/** Maximum characters in a single saved memory note. */
export const MAX_MEMORY_CONTENT_CHARS = 500;

export const AGENT_MEMORY_SCOPES = ["personal", "venue_shared"] as const;
export type AgentMemoryScope = (typeof AGENT_MEMORY_SCOPES)[number];

export interface AgentMemoryNoteRecord {
  readonly id: string;
  readonly venueId: string;
  readonly scope: AgentMemoryScope;
  readonly content: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type CreateMemoryNoteResult =
  | { readonly ok: true; readonly note: AgentMemoryNoteRecord }
  | { readonly ok: false; readonly error: "limit_reached" | "empty" };

export interface AgentMemoryRepository {
  list(userId: string, venueId: string): Promise<AgentMemoryNoteRecord[]>;
  create(
    userId: string,
    venueId: string,
    content: string,
    scope?: AgentMemoryScope
  ): Promise<CreateMemoryNoteResult>;
  update(
    userId: string,
    venueId: string,
    id: string,
    content: string
  ): Promise<AgentMemoryNoteRecord | null>;
  delete(userId: string, venueId: string, id: string): Promise<boolean>;
}

function normalizeContent(raw: string): string {
  return raw.trim().slice(0, MAX_MEMORY_CONTENT_CHARS);
}

function toScope(raw: string | undefined): AgentMemoryScope {
  return raw === "venue_shared" ? "venue_shared" : "personal";
}

function toRecord(row: {
  id: string;
  venueId: string;
  scope?: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}): AgentMemoryNoteRecord {
  return {
    id: row.id,
    venueId: row.venueId,
    scope: toScope(row.scope),
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const prismaAgentMemoryRepository: AgentMemoryRepository = {
  async list(userId, venueId) {
    const rows = await prisma.agentMemoryNote.findMany({
      where: {
        OR: [
          { userId, venueId },
          { venueId, scope: "venue_shared" },
        ],
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      take: MAX_MEMORY_NOTES_PER_SCOPE,
    });
    return rows.map(toRecord);
  },

  async create(userId, venueId, rawContent, scope = "personal") {
    const content = normalizeContent(rawContent);
    if (!content) return { ok: false, error: "empty" };
    return prisma.$transaction(async (tx) => {
      const lockKey = `agent_memory:${venueId}:${userId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
      const existingCount = await tx.agentMemoryNote.count({ where: { userId, venueId } });
      if (existingCount >= MAX_MEMORY_NOTES_PER_SCOPE) {
        return { ok: false, error: "limit_reached" };
      }
      const created = await tx.agentMemoryNote.create({
        data: { userId, venueId, scope, content },
      });
      return { ok: true, note: toRecord(created) };
    });
  },

  async update(userId, venueId, id, rawContent) {
    const content = normalizeContent(rawContent);
    if (!content) return null;
    const updated = await prisma.agentMemoryNote.updateMany({
      where: { id, userId, venueId },
      data: { content },
    });
    if (updated.count === 0) return null;
    const row = await prisma.agentMemoryNote.findFirst({ where: { id, userId, venueId } });
    return row ? toRecord(row) : null;
  },

  async delete(userId, venueId, id) {
    const res = await prisma.agentMemoryNote.deleteMany({
      where: { id, userId, venueId },
    });
    return res.count > 0;
  },
};

interface StoredMemoryNote extends AgentMemoryNoteRecord {
  readonly userId: string;
}

/** In-memory repository for deterministic unit and route tests. */
export function createMemoryAgentMemoryRepository(): AgentMemoryRepository {
  const rows = new Map<string, StoredMemoryNote>();

  return {
    async list(userId, venueId) {
      return [...rows.values()]
        .filter((r) => r.venueId === venueId && (r.userId === userId || r.scope === "venue_shared"))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, MAX_MEMORY_NOTES_PER_SCOPE)
        .map(({ userId: _u, ...rest }) => rest);
    },

    async create(userId, venueId, rawContent, scope = "personal") {
      const content = normalizeContent(rawContent);
      if (!content) return { ok: false, error: "empty" };
      const count = [...rows.values()].filter(
        (r) => r.userId === userId && r.venueId === venueId
      ).length;
      if (count >= MAX_MEMORY_NOTES_PER_SCOPE) {
        return { ok: false, error: "limit_reached" };
      }
      const now = new Date().toISOString();
      const id = `mem_${randomUUID()}`;
      const record: StoredMemoryNote = {
        id,
        userId,
        venueId,
        scope,
        content,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(id, record);
      const { userId: _u, ...rest } = record;
      return { ok: true, note: rest };
    },

    async update(userId, venueId, id, rawContent) {
      const content = normalizeContent(rawContent);
      const existing = rows.get(id);
      if (!content || !existing || existing.userId !== userId || existing.venueId !== venueId) {
        return null;
      }
      const next: StoredMemoryNote = {
        ...existing,
        content,
        updatedAt: new Date().toISOString(),
      };
      rows.set(id, next);
      const { userId: _u, ...rest } = next;
      return rest;
    },

    async delete(userId, venueId, id) {
      const existing = rows.get(id);
      if (!existing || existing.userId !== userId || existing.venueId !== venueId) return false;
      rows.delete(id);
      return true;
    },
  };
}
