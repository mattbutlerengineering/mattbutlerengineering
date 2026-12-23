import { randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import {
  mergeRecentEntities,
  parseRecentEntities,
  type RecentEntity,
} from "./chat-recent-entities.js";

/**
 * Saved chat threads (#12061). Every call takes `userId` and `venueId` and filters on
 * both with the id: there is no tenant RLS here, so no query may run without them.
 * Content and titles are guest-adjacent and are never logged.
 */

const MAX_MESSAGES_PER_CONVERSATION = 1000;
const TITLE_MAX = 60;

export type ProposalState = "pending" | "confirmed" | "cancelled" | "unconfirmed";

export interface Scope {
  readonly id: string;
  readonly userId: string;
  readonly venueId: string;
}

export interface MessageInput {
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly toolState?: unknown;
  readonly proposalState?: ProposalState;
  readonly recentEntities?: readonly RecentEntity[];
}

export interface StoredMessage {
  readonly position: number;
  readonly idempotencyKey: string;
  readonly role: string;
  readonly content: string;
  readonly toolState: unknown;
  readonly proposalState: ProposalState | null;
  readonly createdAt: Date;
}

export interface ConversationSummary {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: Date;
}

export type AppendResult = "ok" | "not-found" | "full";
export type ProposalResult = "ok" | "not-found" | "conflict";

export interface ChatConversationRepository {
  list(
    userId: string,
    venueId: string,
    opts: { readonly cursor?: Date; readonly limit: number }
  ): Promise<ConversationSummary[]>;
  create(userId: string, venueId: string): Promise<{ readonly id: string }>;
  get(
    scope: Scope,
    opts: { readonly before?: number; readonly limit: number }
  ): Promise<{
    readonly id: string;
    readonly title: string;
    readonly recentEntities: RecentEntity[];
    readonly messages: StoredMessage[];
  } | null>;
  getRecentEntities(scope: Scope): Promise<RecentEntity[]>;
  mergeRecentEntities(
    scope: Scope,
    incoming: readonly RecentEntity[]
  ): Promise<RecentEntity[] | null>;
  append(scope: Scope, key: string, message: MessageInput): Promise<AppendResult>;
  setProposal(
    scope: Scope,
    key: string,
    state: Exclude<ProposalState, "pending">
  ): Promise<ProposalResult>;
  remove(scope: Scope): Promise<boolean>;
  /** Hard-deletes up to `limit` conversations last updated before `cutoff`; returns how many went. */
  purgeExpired(cutoff: Date, limit: number): Promise<number>;
  /** Venue-owner purge of any author's conversation in the venue, with one audit row, atomically. */
  purgeAsOwner(input: {
    readonly id: string;
    readonly venueId: string;
    readonly purgedByUserId: string;
  }): Promise<boolean>;
}

function titleFrom(content: string): string {
  return content.trim().slice(0, TITLE_MAX);
}

/** True when `from` may move to `to`: only a pending proposal moves, and never back. */
export function canMoveProposal(from: ProposalState | null, to: ProposalState): boolean {
  return from === "pending" && to !== "pending";
}

const UNIQUE_VIOLATION = "P2002";

export const prismaChatConversationRepository: ChatConversationRepository = {
  async list(userId, venueId, { cursor, limit }) {
    return prisma.chatConversation.findMany({
      where: { userId, venueId, ...(cursor ? { updatedAt: { lt: cursor } } : {}) },
      orderBy: { updatedAt: "desc" },
      take: limit,
      select: { id: true, title: true, updatedAt: true },
    });
  },

  async create(userId, venueId) {
    return prisma.chatConversation.create({ data: { userId, venueId }, select: { id: true } });
  },

  async get({ id, userId, venueId }, { before, limit }) {
    const conversation = await prisma.chatConversation.findFirst({
      where: { id, userId, venueId },
      select: { id: true, title: true, recentEntities: true },
    });
    if (!conversation) return null;
    const rows = await prisma.chatConversationMessage.findMany({
      where: { conversationId: id, ...(before === undefined ? {} : { position: { lt: before } }) },
      orderBy: { position: "desc" },
      take: limit,
    });
    const messages = rows.reverse().map((row) => ({
      position: row.position,
      idempotencyKey: row.idempotencyKey,
      role: row.role,
      content: row.content,
      toolState: row.toolState,
      proposalState: row.proposalState as ProposalState | null,
      createdAt: row.createdAt,
    }));
    return {
      id: conversation.id,
      title: conversation.title,
      recentEntities: parseRecentEntities(conversation.recentEntities),
      messages,
    };
  },

  async getRecentEntities({ id, userId, venueId }) {
    const conversation = await prisma.chatConversation.findFirst({
      where: { id, userId, venueId },
      select: { recentEntities: true },
    });
    return conversation ? parseRecentEntities(conversation.recentEntities) : [];
  },

  async mergeRecentEntities({ id, userId, venueId }, incoming) {
    if (incoming.length === 0) {
      const existing = await prisma.chatConversation.findFirst({
        where: { id, userId, venueId },
        select: { recentEntities: true },
      });
      return existing ? parseRecentEntities(existing.recentEntities) : null;
    }
    return prisma.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === "function") {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM chat_conversations
          WHERE id = ${id} AND user_id = ${userId} AND venue_id = ${venueId}
          FOR UPDATE
        `;
        if (locked.length === 0) return null;
      }
      const conversation = await tx.chatConversation.findFirst({
        where: { id, userId, venueId },
        select: { recentEntities: true },
      });
      if (!conversation) return null;
      const merged = mergeRecentEntities(
        parseRecentEntities(conversation.recentEntities),
        incoming
      );
      await tx.chatConversation.update({
        where: { id },
        data: { recentEntities: merged as unknown as Prisma.InputJsonValue },
      });
      return merged;
    });
  },

  async append({ id, userId, venueId }, key, message) {
    // Two appends can pick the same next position; the loser hits the unique index and retries.
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await prisma.$transaction(async (tx) => {
          if (typeof tx.$queryRaw === "function") {
            const locked = await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM chat_conversations
              WHERE id = ${id} AND user_id = ${userId} AND venue_id = ${venueId}
              FOR UPDATE
            `;
            if (locked.length === 0) return "not-found" as const;
          }
          const conversation = await tx.chatConversation.findFirst({
            where: { id, userId, venueId },
            select: { title: true, recentEntities: true },
          });
          if (!conversation) return "not-found" as const;
          const toolState =
            message.toolState === undefined
              ? undefined
              : (message.toolState as Prisma.InputJsonValue);
          const existing = await tx.chatConversationMessage.findUnique({
            where: { conversationId_idempotencyKey: { conversationId: id, idempotencyKey: key } },
            select: { id: true },
          });
          if (existing) {
            await tx.chatConversationMessage.update({
              where: { id: existing.id },
              data: { content: message.content, role: message.role, toolState },
            });
          } else {
            const last = await tx.chatConversationMessage.findFirst({
              where: { conversationId: id },
              orderBy: { position: "desc" },
              select: { position: true },
            });
            const position = last ? last.position + 1 : 0;
            if (position >= MAX_MESSAGES_PER_CONVERSATION) return "full" as const;
            await tx.chatConversationMessage.create({
              data: {
                conversationId: id,
                position,
                idempotencyKey: key,
                role: message.role,
                content: message.content,
                toolState,
                proposalState: message.proposalState,
              },
            });
          }
          const title =
            conversation.title === "" && message.role === "user"
              ? titleFrom(message.content)
              : undefined;
          const mergedEntities =
            message.recentEntities && message.recentEntities.length > 0
              ? mergeRecentEntities(
                  parseRecentEntities(conversation.recentEntities),
                  message.recentEntities
                )
              : undefined;
          await tx.chatConversation.update({
            where: { id },
            data: {
              updatedAt: new Date(),
              ...(title ? { title } : {}),
              ...(mergedEntities
                ? { recentEntities: mergedEntities as unknown as Prisma.InputJsonValue }
                : {}),
            },
          });
          return "ok" as const;
        });
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== UNIQUE_VIOLATION || attempt === 3) throw error;
      }
    }
    return "not-found";
  },

  async setProposal({ id, userId, venueId }, key, state) {
    const owned = await prisma.chatConversation.findFirst({
      where: { id, userId, venueId },
      select: { id: true },
    });
    if (!owned) return "not-found";
    const row = await prisma.chatConversationMessage.findUnique({
      where: { conversationId_idempotencyKey: { conversationId: id, idempotencyKey: key } },
      select: { id: true, proposalState: true },
    });
    if (!row) return "not-found";
    // The guard is in the where clause too, so a racing second move cannot win.
    const moved = await prisma.chatConversationMessage.updateMany({
      where: { id: row.id, proposalState: "pending" },
      data: { proposalState: state },
    });
    return moved.count === 1 ? "ok" : "conflict";
  },

  async remove({ id, userId, venueId }) {
    const gone = await prisma.chatConversation.deleteMany({ where: { id, userId, venueId } });
    return gone.count === 1;
  },

  async purgeExpired(cutoff, limit) {
    const expired = await prisma.chatConversation.findMany({
      where: { updatedAt: { lt: cutoff } },
      select: { id: true },
      take: limit,
    });
    if (expired.length === 0) return 0;
    // Messages go with their conversation (ON DELETE CASCADE). The cutoff is repeated so a
    // thread that was written to after the read is kept.
    const gone = await prisma.chatConversation.deleteMany({
      where: { id: { in: expired.map((c) => c.id) }, updatedAt: { lt: cutoff } },
    });
    return gone.count;
  },

  async purgeAsOwner({ id, venueId, purgedByUserId }) {
    return prisma.$transaction(async (tx) => {
      const found = await tx.chatConversation.findFirst({
        where: { id, venueId },
        select: { id: true },
      });
      if (!found) return false;
      const deleted = await tx.chatConversation.deleteMany({ where: { id, venueId } });
      if (deleted.count === 0) return false;
      await tx.chatPurgeAudit.create({ data: { venueId, conversationId: id, purgedByUserId } });
      return true;
    });
  },
};

interface MemoryConversation extends ConversationSummary {
  readonly userId: string;
  readonly venueId: string;
  readonly recentEntities: RecentEntity[];
}

/** In-memory repository with the same contract, for route tests. */
export function createMemoryChatConversationRepository(): ChatConversationRepository & {
  rowCounts(): { conversations: number; messages: number };
  audits(): { venueId: string; conversationId: string; purgedByUserId: string; purgedAt: Date }[];
} {
  const auditRows: {
    venueId: string;
    conversationId: string;
    purgedByUserId: string;
    purgedAt: Date;
  }[] = [];
  const conversations = new Map<string, MemoryConversation>();
  const messages = new Map<string, StoredMessage[]>();
  const owned = ({ id, userId, venueId }: Scope) => {
    const c = conversations.get(id);
    return c && c.userId === userId && c.venueId === venueId ? c : undefined;
  };
  return {
    async list(userId, venueId, { cursor, limit }) {
      return [...conversations.values()]
        .filter((c) => c.userId === userId && c.venueId === venueId)
        .filter((c) => !cursor || c.updatedAt < cursor)
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, limit)
        .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
    },
    async create(userId, venueId) {
      const id = randomUUID();
      conversations.set(id, {
        id,
        userId,
        venueId,
        title: "",
        recentEntities: [],
        updatedAt: new Date(),
      });
      messages.set(id, []);
      return { id };
    },
    async get(scope, { before, limit }) {
      const c = owned(scope);
      if (!c) return null;
      const rows = (messages.get(c.id) ?? []).filter(
        (m) => before === undefined || m.position < before
      );
      return {
        id: c.id,
        title: c.title,
        recentEntities: c.recentEntities,
        messages: rows.slice(-limit),
      };
    },
    async getRecentEntities(scope) {
      return owned(scope)?.recentEntities ?? [];
    },
    async mergeRecentEntities(scope, incoming) {
      const c = owned(scope);
      if (!c) return null;
      const recentEntities = mergeRecentEntities(c.recentEntities, incoming);
      conversations.set(c.id, { ...c, recentEntities });
      return recentEntities;
    },
    async append(scope, key, message) {
      const c = owned(scope);
      if (!c) return "not-found";
      const rows = messages.get(c.id) ?? [];
      const at = rows.findIndex((m) => m.idempotencyKey === key);
      if (at >= 0) {
        rows[at] = {
          ...rows[at]!,
          role: message.role,
          content: message.content,
          toolState: message.toolState ?? rows[at]!.toolState,
        };
      } else {
        if (rows.length >= MAX_MESSAGES_PER_CONVERSATION) return "full";
        rows.push({
          position: rows.length,
          idempotencyKey: key,
          role: message.role,
          content: message.content,
          toolState: message.toolState ?? null,
          proposalState: message.proposalState ?? null,
          createdAt: new Date(),
        });
      }
      messages.set(c.id, rows);
      const title =
        c.title === "" && message.role === "user" ? titleFrom(message.content) : c.title;
      const recentEntities =
        message.recentEntities && message.recentEntities.length > 0
          ? mergeRecentEntities(c.recentEntities, message.recentEntities)
          : c.recentEntities;
      conversations.set(c.id, { ...c, title, recentEntities, updatedAt: new Date() });
      return "ok";
    },
    async setProposal(scope, key, state) {
      const c = owned(scope);
      const rows = c ? messages.get(c.id) : undefined;
      const at = rows?.findIndex((m) => m.idempotencyKey === key) ?? -1;
      if (!rows || at < 0) return "not-found";
      if (!canMoveProposal(rows[at]!.proposalState, state)) return "conflict";
      rows[at] = { ...rows[at]!, proposalState: state };
      return "ok";
    },
    async remove(scope) {
      const c = owned(scope);
      if (!c) return false;
      conversations.delete(c.id);
      messages.delete(c.id);
      return true;
    },
    async purgeExpired(cutoff, limit) {
      const expired = [...conversations.values()]
        .filter((c) => c.updatedAt < cutoff)
        .slice(0, limit);
      for (const c of expired) {
        conversations.delete(c.id);
        messages.delete(c.id);
      }
      return expired.length;
    },
    async purgeAsOwner({ id, venueId, purgedByUserId }) {
      const c = conversations.get(id);
      if (!c || c.venueId !== venueId) return false;
      conversations.delete(id);
      messages.delete(id);
      auditRows.push({ venueId, conversationId: id, purgedByUserId, purgedAt: new Date() });
      return true;
    },
    audits() {
      return auditRows;
    },
    rowCounts() {
      return {
        conversations: conversations.size,
        messages: [...messages.values()].reduce((n, rows) => n + rows.length, 0),
      };
    },
  };
}
