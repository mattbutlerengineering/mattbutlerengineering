import { describe, expect, it, vi } from "vitest";

const { updateMany, findUnique, update, findMany } = vi.hoisted(() => ({
  updateMany: vi.fn(async () => ({ count: 0 })),
  findUnique: vi.fn(),
  update: vi.fn(async () => ({})),
  findMany: vi.fn(),
}));
vi.mock("./database.js", () => ({
  prisma: { closureOutcome: { updateMany, findUnique, update, findMany } },
}));

const { createPrismaClosureRefundStore } = await import("./closure-refund-store.js");

describe("createPrismaClosureRefundStore.resetToPending", () => {
  it("only moves a failed outcome, never a pending or settled one", async () => {
    await createPrismaClosureRefundStore().resetToPending("out-1");

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "out-1", refund: "failed" },
      data: { refund: "pending" },
    });
  });
});

describe("createPrismaClosureRefundStore.markFailed", () => {
  it("records failed only on an outcome not already settled", async () => {
    await createPrismaClosureRefundStore().markFailed("out-1");

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "out-1", refund: { notIn: ["done", "none"] } },
      data: { refund: "failed" },
    });
  });
});

describe("createPrismaClosureRefundStore.reopenDone", () => {
  it("moves only a done outcome back to pending", async () => {
    await createPrismaClosureRefundStore().reopenDone("out-1");

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "out-1", refund: "done" },
      data: { refund: "pending" },
    });
  });
});

describe("createPrismaClosureRefundStore.load", () => {
  it("reads an outcome by id, with its reservation's status and cancellation reason", async () => {
    findUnique.mockResolvedValueOnce({
      id: "out-1",
      venueId: "v1",
      reservationId: "res-1",
      dateRuleId: "rule-1",
      refund: "pending",
      reservation: { status: "CANCELLED", cancellationReason: "venue_closure" },
    });

    await expect(createPrismaClosureRefundStore().load("out-1")).resolves.toEqual({
      id: "out-1",
      venueId: "v1",
      reservationId: "res-1",
      dateRuleId: "rule-1",
      refund: "pending",
      reservation: { status: "CANCELLED", cancellationReason: "venue_closure" },
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: "out-1" },
      select: {
        id: true,
        venueId: true,
        reservationId: true,
        dateRuleId: true,
        dateExceptionId: true,
        availabilityBlockId: true,
        refund: true,
        reservation: { select: { status: true, cancellationReason: true } },
      },
    });
  });

  it("resolves null when the outcome is gone", async () => {
    findUnique.mockResolvedValueOnce(null);

    await expect(createPrismaClosureRefundStore().load("missing")).resolves.toBeNull();
  });
});

describe("createPrismaClosureRefundStore.setRefund", () => {
  it("writes the refund status named, by id", async () => {
    await createPrismaClosureRefundStore().setRefund("out-1", "done");

    expect(update).toHaveBeenCalledWith({
      where: { id: "out-1" },
      data: { refund: "done" },
    });
  });
});

describe("createPrismaClosureRefundStore.listByRule", () => {
  it("lists a rule's outcomes narrowed to the named statuses", async () => {
    findMany.mockResolvedValueOnce([{ id: "out-1", reservationId: "res-1", refund: "pending" }]);

    await expect(
      createPrismaClosureRefundStore().listByRule("v1", "rule-1", ["pending", "failed"])
    ).resolves.toEqual([{ id: "out-1", reservationId: "res-1", refund: "pending" }]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        venueId: "v1",
        OR: [
          { dateExceptionId: "rule-1" },
          { availabilityBlockId: "rule-1" },
          { dateRuleId: "rule-1" },
        ],
        refund: { in: ["pending", "failed"] },
      },
      select: { id: true, reservationId: true, refund: true },
    });
  });
});
