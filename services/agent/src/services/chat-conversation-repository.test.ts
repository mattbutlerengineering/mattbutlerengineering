import { describe, it, expect, vi, beforeEach } from "vitest";

const { tx, fakePrisma } = vi.hoisted(() => {
  const tx = {
    chatConversation: { findFirst: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
    chatPurgeAudit: { create: vi.fn() },
    chatConversationMessage: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
  const fakePrisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    chatConversation: {
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    chatConversationMessage: { findUnique: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
  };
  return { tx, fakePrisma };
});
vi.mock("./database.js", () => ({ prisma: fakePrisma }));

import {
  prismaChatConversationRepository as repo,
  canMoveProposal,
} from "./chat-conversation-repository.js";

const scope = { id: "c1", userId: "u1", venueId: "v1" };

beforeEach(() => vi.clearAllMocks());

describe("prismaChatConversationRepository", () => {
  it("scopes every lookup by id, user and venue", async () => {
    fakePrisma.chatConversation.deleteMany.mockResolvedValue({ count: 0 });
    await repo.remove(scope);
    expect(fakePrisma.chatConversation.deleteMany).toHaveBeenCalledWith({
      where: { id: "c1", userId: "u1", venueId: "v1" },
    });
    fakePrisma.chatConversation.findMany.mockResolvedValue([]);
    await repo.list("u1", "v1", { limit: 5 });
    expect(fakePrisma.chatConversation.findMany.mock.calls[0]![0].where).toMatchObject({
      userId: "u1",
      venueId: "v1",
    });
  });

  it("appends at the next position and sets the title from the first user message", async () => {
    tx.chatConversation.findFirst.mockResolvedValue({ title: "" });
    tx.chatConversationMessage.findUnique.mockResolvedValue(null);
    tx.chatConversationMessage.findFirst.mockResolvedValue({ position: 4 });
    const result = await repo.append(scope, "k", { role: "user", content: " hello " });
    expect(result).toBe("ok");
    expect(tx.chatConversationMessage.create.mock.calls[0]![0].data.position).toBe(5);
    expect(tx.chatConversation.update.mock.calls[0]![0].data.title).toBe("hello");
  });

  it("retries when a concurrent append took the position", async () => {
    tx.chatConversation.findFirst.mockResolvedValue({ title: "t" });
    tx.chatConversationMessage.findUnique.mockResolvedValue(null);
    tx.chatConversationMessage.findFirst.mockResolvedValue(null);
    tx.chatConversationMessage.create
      .mockRejectedValueOnce({ code: "P2002" })
      .mockResolvedValue({ id: "m1" });
    expect(await repo.append(scope, "k", { role: "user", content: "x" })).toBe("ok");
    expect(tx.chatConversationMessage.create).toHaveBeenCalledTimes(2);
  });

  it("stops at 1000 messages", async () => {
    tx.chatConversation.findFirst.mockResolvedValue({ title: "t" });
    tx.chatConversationMessage.findUnique.mockResolvedValue(null);
    tx.chatConversationMessage.findFirst.mockResolvedValue({ position: 999 });
    expect(await repo.append(scope, "k", { role: "user", content: "x" })).toBe("full");
  });

  it("answers conflict when the proposal already moved", async () => {
    fakePrisma.chatConversation.findFirst.mockResolvedValue({ id: "c1" });
    fakePrisma.chatConversationMessage.findUnique.mockResolvedValue({
      id: "m",
      proposalState: "unconfirmed",
    });
    fakePrisma.chatConversationMessage.updateMany.mockResolvedValue({ count: 0 });
    expect(await repo.setProposal(scope, "k", "confirmed")).toBe("conflict");
  });

  it("locks the conversation row FOR UPDATE inside mergeRecentEntities before reading and updating", async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ id: "c1" }]);
    (tx as Record<string, unknown>).$queryRaw = queryRaw;
    tx.chatConversation.findFirst.mockResolvedValue({
      recentEntities: [{ kind: "guest", id: "g1", label: "Ada" }],
    });
    tx.chatConversation.update.mockResolvedValue({});
    try {
      const merged = await repo.mergeRecentEntities(scope, [
        { kind: "reservation", id: "r1", label: "Ada (19:30)" },
      ]);
      expect(queryRaw).toHaveBeenCalledTimes(1);
      const sqlStrings = queryRaw.mock.calls[0]![0] as TemplateStringsArray;
      expect(sqlStrings.join(" ")).toMatch(/FOR UPDATE/i);
      expect(merged).toEqual([
        { kind: "reservation", id: "r1", label: "Ada (19:30)" },
        { kind: "guest", id: "g1", label: "Ada" },
      ]);
    } finally {
      delete (tx as Record<string, unknown>).$queryRaw;
    }
  });

  it("locks the conversation row FOR UPDATE inside append before reading and merging recentEntities", async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ id: "c1" }]);
    (tx as Record<string, unknown>).$queryRaw = queryRaw;
    tx.chatConversation.findFirst.mockResolvedValue({
      title: "Existing",
      recentEntities: [{ kind: "guest", id: "g1", label: "Ada" }],
    });
    tx.chatConversationMessage.findUnique.mockResolvedValue(null);
    tx.chatConversationMessage.findFirst.mockResolvedValue({ position: 0 });
    tx.chatConversationMessage.create.mockResolvedValue({ id: "m2" });
    tx.chatConversation.update.mockResolvedValue({ id: "c1" });
    try {
      const result = await repo.append(scope, "k2", {
        role: "assistant",
        content: "Done",
        recentEntities: [{ kind: "reservation", id: "r1", label: "Ada (19:30)" }],
      });
      expect(result).toBe("ok");
      expect(queryRaw).toHaveBeenCalledTimes(1);
      const sqlStrings = queryRaw.mock.calls[0]![0] as TemplateStringsArray;
      expect(sqlStrings.join(" ")).toMatch(/FOR UPDATE/i);
      expect(tx.chatConversation.update).toHaveBeenCalledWith({
        where: { id: "c1" },
        data: expect.objectContaining({
          recentEntities: [
            { kind: "reservation", id: "r1", label: "Ada (19:30)" },
            { kind: "guest", id: "g1", label: "Ada" },
          ],
        }),
      });
    } finally {
      delete (tx as Record<string, unknown>).$queryRaw;
    }
  });

  it("returns not-found from append without writing when FOR UPDATE locks zero rows", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    (tx as Record<string, unknown>).$queryRaw = queryRaw;
    try {
      const result = await repo.append(scope, "k3", { role: "user", content: "Hi" });
      expect(result).toBe("not-found");
      expect(tx.chatConversationMessage.create).not.toHaveBeenCalled();
      expect(tx.chatConversation.update).not.toHaveBeenCalled();
    } finally {
      delete (tx as Record<string, unknown>).$queryRaw;
    }
  });
});

describe("canMoveProposal", () => {
  it("moves only from pending, never back", () => {
    expect(canMoveProposal("pending", "confirmed")).toBe(true);
    expect(canMoveProposal("unconfirmed", "confirmed")).toBe(false);
    expect(canMoveProposal(null, "cancelled")).toBe(false);
  });
});

describe("retention and owner purge", () => {
  it("deletes expired conversations in a bounded batch and returns the count", async () => {
    const cutoff = new Date("2026-11-15T00:00:00Z");
    fakePrisma.chatConversation.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    fakePrisma.chatConversation.deleteMany.mockResolvedValue({ count: 2 });

    const n = await repo.purgeExpired(cutoff, 500);

    expect(n).toBe(2);
    expect(fakePrisma.chatConversation.findMany).toHaveBeenCalledWith({
      where: { updatedAt: { lt: cutoff } },
      select: { id: true },
      take: 500,
    });
    expect(fakePrisma.chatConversation.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["a", "b"] }, updatedAt: { lt: cutoff } },
    });
  });

  it("deletes nothing when nothing has expired", async () => {
    fakePrisma.chatConversation.findMany.mockResolvedValue([]);
    expect(await repo.purgeExpired(new Date(), 500)).toBe(0);
    expect(fakePrisma.chatConversation.deleteMany).not.toHaveBeenCalled();
  });

  it("owner purge deletes any author's conversation in the venue and writes an id-only audit row", async () => {
    tx.chatConversation.findFirst.mockResolvedValue({ id: "c1" });
    tx.chatConversation.deleteMany.mockResolvedValue({ count: 1 });

    const done = await repo.purgeAsOwner({ id: "c1", venueId: "v1", purgedByUserId: "owner-1" });

    expect(done).toBe(true);
    expect(tx.chatConversation.findFirst).toHaveBeenCalledWith({
      where: { id: "c1", venueId: "v1" },
      select: { id: true },
    });
    expect(tx.chatPurgeAudit.create).toHaveBeenCalledWith({
      data: { venueId: "v1", conversationId: "c1", purgedByUserId: "owner-1" },
    });
  });

  it("owner purge of a conversation in another venue deletes nothing and audits nothing", async () => {
    tx.chatConversation.findFirst.mockResolvedValue(null);

    const done = await repo.purgeAsOwner({ id: "c1", venueId: "other", purgedByUserId: "owner-1" });

    expect(done).toBe(false);
    expect(tx.chatConversation.deleteMany).not.toHaveBeenCalled();
    expect(tx.chatPurgeAudit.create).not.toHaveBeenCalled();
  });

  it("owner purge writes no audit row and returns false when a concurrent delete already removed the conversation", async () => {
    tx.chatConversation.findFirst.mockResolvedValue({ id: "c1" });
    tx.chatConversation.deleteMany.mockResolvedValue({ count: 0 });

    const done = await repo.purgeAsOwner({ id: "c1", venueId: "v1", purgedByUserId: "owner-2" });

    expect(done).toBe(false);
    expect(tx.chatPurgeAudit.create).not.toHaveBeenCalled();
  });
});
