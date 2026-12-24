import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

import { prisma } from "./database.js";
import { prismaConfirmedRunStore } from "./gen-confirmed-run-store.js";

describe("prismaConfirmedRunStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.$executeRaw).mockReset();
    vi.mocked(prisma.$queryRaw).mockReset();
  });

  describe("claim", () => {
    it("sweeps expired rows, then claims a key no one holds", async () => {
      vi.mocked(prisma.$executeRaw)
        .mockResolvedValueOnce(0) // sweep delete
        .mockResolvedValueOnce(1); // insert landed the row

      const result = await prismaConfirmedRunStore.claim("key-1", "input-1");

      expect(result).toEqual({ claimed: true });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it("returns the stored run when another process already holds the key", async () => {
      vi.mocked(prisma.$executeRaw)
        .mockResolvedValueOnce(0) // sweep delete
        .mockResolvedValueOnce(0); // insert conflicted: a row is already there
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
        { input: "input-1", settled: true, outcome: { ok: true } },
      ]);

      const result = await prismaConfirmedRunStore.claim("key-1", "input-1");

      expect(result).toEqual({
        claimed: false,
        run: { input: "input-1", settled: true, outcome: { ok: true } },
      });
    });

    it("retries as a fresh claim when the row is released between the insert and the read", async () => {
      vi.mocked(prisma.$executeRaw)
        .mockResolvedValueOnce(0) // sweep delete (1st attempt)
        .mockResolvedValueOnce(0) // insert conflicted (1st attempt)
        .mockResolvedValueOnce(0) // sweep delete (2nd attempt)
        .mockResolvedValueOnce(1); // insert lands the row (2nd attempt)
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([]); // row gone by the time we read it

      const result = await prismaConfirmedRunStore.claim("key-1", "input-1");

      expect(result).toEqual({ claimed: true });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(4);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it("fails after a bounded number of retries instead of recursing forever under churn", async () => {
      vi.mocked(prisma.$executeRaw).mockResolvedValue(0);
      vi.mocked(prisma.$queryRaw)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error("unbounded retry detected"));

      await expect(prismaConfirmedRunStore.claim("key-churn", "input-1")).rejects.toThrow(
        /after 5 attempts/
      );
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(10);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(5);
    });
  });

  describe("finish", () => {
    it("marks the run settled, storing the outcome as JSON", async () => {
      await prismaConfirmedRunStore.finish("key-1", { ok: true });

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [, outcomeJson, key] = vi.mocked(prisma.$executeRaw).mock.calls[0]!;
      expect(outcomeJson).toBe(JSON.stringify({ ok: true }));
      expect(key).toBe("key-1");
    });

    it("stores a JSON null when the outcome is undefined", async () => {
      await prismaConfirmedRunStore.finish("key-1", undefined);

      const [, outcomeJson] = vi.mocked(prisma.$executeRaw).mock.calls[0]!;
      expect(outcomeJson).toBe(JSON.stringify(null));
    });
  });

  describe("release", () => {
    it("deletes the record so the action can run again", async () => {
      await prismaConfirmedRunStore.release("key-1");

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [, key] = vi.mocked(prisma.$executeRaw).mock.calls[0]!;
      expect(key).toBe("key-1");
    });
  });
});
