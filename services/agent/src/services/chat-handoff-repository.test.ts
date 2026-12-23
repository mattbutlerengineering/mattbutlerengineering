import { describe, it, expect, vi, beforeEach } from "vitest";

const { tx, fakePrisma } = vi.hoisted(() => {
  const tx = {
    chatHandoff: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const fakePrisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    chatHandoff: {
      findMany: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  return { tx, fakePrisma };
});

vi.mock("./database.js", () => ({ prisma: fakePrisma }));

import { prismaChatHandoffRepository as repo } from "./chat-handoff-repository.js";

const NOW = new Date("2026-12-23T22:00:00.000Z");

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "ho-1",
    venueId: "v1",
    fromUserId: "user-0",
    toUserId: "user-a",
    toLabel: "Sam",
    reason: "Shift change",
    summary: "VIP arriving late",
    suggestedNextStep: "Hold table 14",
    note: null,
    pendingActions: ["Confirm table 14"],
    status: "open",
    claimedByUserId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("prismaChatHandoffRepository", () => {
  it("resolve atomically sets claimedByUserId only when unclaimed (where: claimedByUserId: null)", async () => {
    tx.chatHandoff.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.chatHandoff.findFirst.mockResolvedValueOnce(
      makeRow({ status: "resolved", claimedByUserId: "user-b" })
    );

    const resolved = await repo.resolve("v1", "ho-1", "user-b");

    expect(fakePrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.chatHandoff.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.chatHandoff.updateMany).toHaveBeenCalledWith({
      where: { id: "ho-1", venueId: "v1", claimedByUserId: null },
      data: { status: "resolved", claimedByUserId: "user-b" },
    });
    expect(resolved).toMatchObject({ status: "resolved", claimedByUserId: "user-b" });
  });

  it("resolve preserves a concurrent claim without overwriting claimedByUserId", async () => {
    tx.chatHandoff.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    tx.chatHandoff.findFirst.mockResolvedValueOnce(
      makeRow({ status: "resolved", claimedByUserId: "user-a" })
    );

    const resolved = await repo.resolve("v1", "ho-1", "user-b");

    expect(tx.chatHandoff.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.chatHandoff.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: "ho-1", venueId: "v1", claimedByUserId: { not: null } },
      data: { status: "resolved" },
    });
    expect(resolved).toMatchObject({ status: "resolved", claimedByUserId: "user-a" });
  });

  it("resolve returns null for missing or foreign-venue handoff when both conditional updates match zero rows", async () => {
    tx.chatHandoff.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });

    const resolved = await repo.resolve("v1", "missing", "user-b");

    expect(resolved).toBeNull();
    expect(tx.chatHandoff.findFirst).not.toHaveBeenCalled();
  });

  it("claim updates only open/claimed rows in the owning venue and returns null for resolved/foreign handoffs", async () => {
    fakePrisma.chatHandoff.updateMany.mockResolvedValueOnce({ count: 1 });
    fakePrisma.chatHandoff.findFirst.mockResolvedValueOnce(
      makeRow({ status: "claimed", claimedByUserId: "user-a" })
    );

    const claimed = await repo.claim("v1", "ho-1", "user-a");

    expect(fakePrisma.chatHandoff.updateMany).toHaveBeenCalledWith({
      where: { id: "ho-1", venueId: "v1", status: { in: ["open", "claimed"] } },
      data: { status: "claimed", claimedByUserId: "user-a" },
    });
    expect(claimed).toMatchObject({ status: "claimed", claimedByUserId: "user-a" });

    fakePrisma.chatHandoff.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await repo.claim("v1", "resolved-or-foreign", "user-a")).toBeNull();
  });
});
