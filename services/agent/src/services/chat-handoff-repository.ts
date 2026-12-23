import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";

export type ChatHandoffStatus = "open" | "claimed" | "resolved";

export interface ChatHandoffRecord {
  readonly id: string;
  readonly venueId: string;
  readonly fromUserId: string;
  readonly toUserId: string | null;
  readonly toLabel: string | null;
  readonly reason: string;
  readonly summary: string;
  readonly suggestedNextStep: string;
  readonly note: string | null;
  readonly pendingActions: readonly string[];
  readonly status: ChatHandoffStatus;
  readonly claimedByUserId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateChatHandoffInput {
  readonly venueId: string;
  readonly fromUserId: string;
  readonly toUserId?: string | null;
  readonly toLabel?: string | null;
  readonly reason: string;
  readonly summary: string;
  readonly suggestedNextStep: string;
  readonly note?: string | null;
  readonly pendingActions?: readonly string[];
}

export interface ChatHandoffRepository {
  list(venueId: string, status?: ChatHandoffStatus): Promise<ChatHandoffRecord[]>;
  create(input: CreateChatHandoffInput): Promise<ChatHandoffRecord>;
  claim(venueId: string, id: string, userId: string): Promise<ChatHandoffRecord | null>;
  resolve(venueId: string, id: string, userId: string): Promise<ChatHandoffRecord | null>;
}

function asStringArray(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
}

function toRecord(row: {
  id: string;
  venueId: string;
  fromUserId: string;
  toUserId: string | null;
  toLabel: string | null;
  reason: string;
  summary: string;
  suggestedNextStep: string;
  note: string | null;
  pendingActions: unknown;
  status: string;
  claimedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ChatHandoffRecord {
  const status: ChatHandoffStatus =
    row.status === "claimed" || row.status === "resolved" ? row.status : "open";
  return {
    id: row.id,
    venueId: row.venueId,
    fromUserId: row.fromUserId,
    toUserId: row.toUserId,
    toLabel: row.toLabel,
    reason: row.reason,
    summary: row.summary,
    suggestedNextStep: row.suggestedNextStep,
    note: row.note,
    pendingActions: asStringArray(row.pendingActions),
    status,
    claimedByUserId: row.claimedByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const prismaChatHandoffRepository: ChatHandoffRepository = {
  async list(venueId, status) {
    const rows = await prisma.chatHandoff.findMany({
      where: {
        venueId,
        ...(status ? { status } : { status: { in: ["open", "claimed"] } }),
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return rows.map(toRecord);
  },

  async create(input) {
    const created = await prisma.chatHandoff.create({
      data: {
        venueId: input.venueId,
        fromUserId: input.fromUserId,
        toUserId: input.toUserId ?? null,
        toLabel: input.toLabel ?? null,
        reason: input.reason,
        summary: input.summary,
        suggestedNextStep: input.suggestedNextStep,
        note: input.note ?? null,
        pendingActions:
          input.pendingActions && input.pendingActions.length > 0
            ? [...input.pendingActions]
            : Prisma.JsonNull,
        status: "open",
      },
    });
    return toRecord(created);
  },

  async claim(venueId, id, userId) {
    const updated = await prisma.chatHandoff.updateMany({
      where: { id, venueId, status: { in: ["open", "claimed"] } },
      data: { status: "claimed", claimedByUserId: userId },
    });
    if (updated.count === 0) return null;
    const row = await prisma.chatHandoff.findFirst({ where: { id, venueId } });
    return row ? toRecord(row) : null;
  },

  async resolve(venueId, id, userId) {
    return prisma.$transaction(async (tx) => {
      const claimedAndResolved = await tx.chatHandoff.updateMany({
        where: { id, venueId, claimedByUserId: null },
        data: { status: "resolved", claimedByUserId: userId },
      });
      if (claimedAndResolved.count === 0) {
        const resolvedExistingClaim = await tx.chatHandoff.updateMany({
          where: { id, venueId, claimedByUserId: { not: null } },
          data: { status: "resolved" },
        });
        if (resolvedExistingClaim.count === 0) return null;
      }
      const row = await tx.chatHandoff.findFirst({ where: { id, venueId } });
      return row ? toRecord(row) : null;
    });
  },
};

export function createMemoryChatHandoffRepository(): ChatHandoffRepository {
  const rows = new Map<string, ChatHandoffRecord>();

  return {
    async list(venueId, status) {
      return [...rows.values()]
        .filter(
          (r) =>
            r.venueId === venueId &&
            (status ? r.status === status : r.status === "open" || r.status === "claimed")
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 50);
    },

    async create(input) {
      const now = new Date().toISOString();
      const record: ChatHandoffRecord = {
        id: `ho_${randomUUID()}`,
        venueId: input.venueId,
        fromUserId: input.fromUserId,
        toUserId: input.toUserId ?? null,
        toLabel: input.toLabel ?? null,
        reason: input.reason,
        summary: input.summary,
        suggestedNextStep: input.suggestedNextStep,
        note: input.note ?? null,
        pendingActions: input.pendingActions ? [...input.pendingActions] : [],
        status: "open",
        claimedByUserId: null,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(record.id, record);
      return record;
    },

    async claim(venueId, id, userId) {
      const existing = rows.get(id);
      if (!existing || existing.venueId !== venueId || existing.status === "resolved") return null;
      const next: ChatHandoffRecord = {
        ...existing,
        status: "claimed",
        claimedByUserId: userId,
        updatedAt: new Date().toISOString(),
      };
      rows.set(id, next);
      return next;
    },

    async resolve(venueId, id, userId) {
      const existing = rows.get(id);
      if (!existing || existing.venueId !== venueId) return null;
      const next: ChatHandoffRecord = {
        ...existing,
        status: "resolved",
        claimedByUserId: existing.claimedByUserId ?? userId,
        updatedAt: new Date().toISOString(),
      };
      rows.set(id, next);
      return next;
    },
  };
}
