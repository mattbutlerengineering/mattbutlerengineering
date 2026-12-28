import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database.js", () => ({
  prisma: {
    storedSpec: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
    },
  },
}));

import type { StoredSpec } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { storedSpecService, mapStoredSpec, mapStoredSpecPublic } from "./stored-spec.js";

const mockSpec = {
  id: "spec-1",
  userId: "user-1",
  prompt: "Build a landing page",
  kind: "generate",
  spec: { components: ["hero", "footer"] },
  rawLines: ["line 1", "line 2"],
  isFavorite: false,
  refinement: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const p2025 = () =>
  Object.assign(new Error("Record to delete/update does not exist"), { code: "P2025" });

describe("stored-spec", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("mapStoredSpec", () => {
    it("maps prisma model to response format with ISO date strings", () => {
      const result = mapStoredSpec(mockSpec);

      expect(result).toEqual({
        id: "spec-1",
        userId: "user-1",
        prompt: "Build a landing page",
        kind: "generate",
        spec: { components: ["hero", "footer"] },
        rawLines: ["line 1", "line 2"],
        isFavorite: false,
        refinement: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
    });

    it("preserves isFavorite true value", () => {
      const favorited = { ...mockSpec, isFavorite: true };
      const result = mapStoredSpec(favorited);
      expect(result.isFavorite).toBe(true);
    });
  });

  describe("refinement", () => {
    const refinement = { parentId: "spec-0", path: "children.0", before: "a", after: "b" };

    it("maps a stored refinement through", () => {
      expect(mapStoredSpec({ ...mockSpec, refinement }).refinement).toEqual(refinement);
      expect(mapStoredSpecPublic({ ...mockSpec, refinement }).refinement).toEqual(refinement);
    });

    it("persists a refinement whose parent belongs to the same user", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce({
        ...mockSpec,
        id: "spec-0",
      });
      vi.mocked(prisma.storedSpec.create).mockResolvedValueOnce(mockSpec);

      await storedSpecService.create({
        userId: "user-1",
        prompt: "p",
        kind: "refine",
        spec: {},
        rawLines: [],
        refinement,
      });

      expect(prisma.storedSpec.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ refinement }),
      });
    });

    it("rejects a parent owned by another user", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce({
        ...mockSpec,
        id: "spec-0",
        userId: "someone-else",
      });

      await expect(
        storedSpecService.create({
          userId: "user-1",
          prompt: "p",
          kind: "refine",
          spec: {},
          rawLines: [],
          refinement,
        })
      ).rejects.toThrow("Not found");
      expect(prisma.storedSpec.create).not.toHaveBeenCalled();
    });

    it("rejects a missing parent", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(null);

      await expect(
        storedSpecService.create({
          userId: "user-1",
          prompt: "p",
          kind: "refine",
          spec: {},
          rawLines: [],
          refinement,
        })
      ).rejects.toThrow("Not found");
    });

    it("allows a null parentId without a lookup", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.storedSpec.create).mockResolvedValueOnce(mockSpec);
      const root = { ...refinement, parentId: null };

      await storedSpecService.create({
        userId: "user-1",
        prompt: "p",
        kind: "refine",
        spec: {},
        rawLines: [],
        refinement: root,
      });

      expect(prisma.storedSpec.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("mapStoredSpecPublic", () => {
    it("omits userId while keeping every other field", () => {
      const result = mapStoredSpecPublic(mockSpec);

      expect(result).not.toHaveProperty("userId");
      expect(result).toEqual({
        id: "spec-1",
        prompt: "Build a landing page",
        kind: "generate",
        spec: { components: ["hero", "footer"] },
        rawLines: ["line 1", "line 2"],
        isFavorite: false,
        refinement: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("list", () => {
    function fakeTable(rows: StoredSpec[]) {
      vi.mocked(prisma.storedSpec.findMany).mockImplementation(((args: {
        where: { isFavorite?: boolean };
        take?: number;
      }) =>
        Promise.resolve(
          rows
            .filter(
              (r) => args.where.isFavorite === undefined || r.isFavorite === args.where.isFavorite
            )
            .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
            .slice(0, args.take)
        )) as unknown as typeof prisma.storedSpec.findMany);
    }

    const specAt = (n: number, isFavorite: boolean): StoredSpec => ({
      ...mockSpec,
      id: `spec-${n}`,
      isFavorite,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
    });

    it("keeps a favorite listed after 100 newer specs, newest first", async () => {
      const newer = Array.from({ length: 101 }, (_, i) => specAt(i + 1, false));
      fakeTable([specAt(0, true), ...newer]);

      const result = await storedSpecService.list("user-1");

      expect(result.map((r) => r.id)).toEqual([
        ...Array.from({ length: 100 }, (_, i) => `spec-${101 - i}`),
        "spec-0",
      ]);
      for (const [args] of vi.mocked(prisma.storedSpec.findMany).mock.calls) {
        expect(args?.where).toMatchObject({ userId: "user-1" });
      }
    });

    it("returns empty array when user has no specs", async () => {
      fakeTable([]);
      const result = await storedSpecService.list("user-2");
      expect(result).toEqual([]);
    });
  });

  describe("getById", () => {
    it("returns spec when found", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);

      const result = await storedSpecService.getById("spec-1");

      expect(prisma.storedSpec.findUnique).toHaveBeenCalledWith({
        where: { id: "spec-1" },
      });
      expect(result).toEqual(mockSpec);
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(null);

      const result = await storedSpecService.getById("nonexistent");
      expect(result).toBeNull();
    });
  });

  describe("create", () => {
    it("creates a spec and returns the result", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.storedSpec.create).mockResolvedValueOnce(mockSpec);

      const result = await storedSpecService.create({
        userId: "user-1",
        prompt: "Build a landing page",
        kind: "refine",
        spec: { components: ["hero", "footer"] },
        rawLines: ["line 1", "line 2"],
      });

      expect(prisma.storedSpec.create).toHaveBeenCalledWith({
        data: {
          userId: "user-1",
          prompt: "Build a landing page",
          kind: "refine",
          spec: { components: ["hero", "footer"] },
          rawLines: ["line 1", "line 2"],
        },
      });
      expect(result).toEqual(mockSpec);
    });

    it("enforces cap by deleting oldest unfavorited spec when at limit", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(100);
      vi.mocked(prisma.storedSpec.findFirst).mockResolvedValueOnce({
        id: "oldest-spec",
      } as never);
      vi.mocked(prisma.storedSpec.delete).mockResolvedValueOnce(mockSpec);
      vi.mocked(prisma.storedSpec.create).mockResolvedValueOnce(mockSpec);

      await storedSpecService.create({
        userId: "user-1",
        prompt: "New spec",
        kind: "generate",
        spec: {},
        rawLines: [],
      });

      expect(prisma.storedSpec.findFirst).toHaveBeenCalledWith({
        where: { userId: "user-1", isFavorite: false },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      expect(prisma.storedSpec.delete).toHaveBeenCalledWith({
        where: { id: "oldest-spec" },
      });
    });

    it("does not delete when under the cap", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(50);
      vi.mocked(prisma.storedSpec.create).mockResolvedValueOnce(mockSpec);

      await storedSpecService.create({
        userId: "user-1",
        prompt: "New spec",
        kind: "generate",
        spec: {},
        rawLines: [],
      });

      expect(prisma.storedSpec.findFirst).not.toHaveBeenCalled();
      expect(prisma.storedSpec.delete).not.toHaveBeenCalled();
    });
  });

  describe("toggleFavorite", () => {
    it("toggles isFavorite from false to true", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);
      const toggled = { ...mockSpec, isFavorite: true };
      vi.mocked(prisma.storedSpec.update).mockResolvedValueOnce(toggled);

      const result = await storedSpecService.toggleFavorite("spec-1", "user-1");

      expect(prisma.storedSpec.update).toHaveBeenCalledWith({
        where: { id: "spec-1" },
        data: { isFavorite: true },
      });
      expect(result.isFavorite).toBe(true);
    });

    it("toggles isFavorite from true to false", async () => {
      const favorited = { ...mockSpec, isFavorite: true };
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(favorited);
      const unfavorited = { ...mockSpec, isFavorite: false };
      vi.mocked(prisma.storedSpec.update).mockResolvedValueOnce(unfavorited);

      const result = await storedSpecService.toggleFavorite("spec-1", "user-1");

      expect(prisma.storedSpec.update).toHaveBeenCalledWith({
        where: { id: "spec-1" },
        data: { isFavorite: false },
      });
      expect(result.isFavorite).toBe(false);
    });

    it("throws when spec does not exist", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(null);

      await expect(storedSpecService.toggleFavorite("nonexistent", "user-1")).rejects.toThrow(
        "Not found"
      );
    });

    it("throws when spec belongs to different user", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);

      await expect(storedSpecService.toggleFavorite("spec-1", "other-user")).rejects.toThrow(
        "Not found"
      );
    });

    it("throws Not found when spec is deleted concurrently (P2025)", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);
      vi.mocked(prisma.storedSpec.update).mockRejectedValueOnce(p2025());

      await expect(storedSpecService.toggleFavorite("spec-1", "user-1")).rejects.toThrow(
        "Not found"
      );
    });

    it("rethrows non-P2025 update errors", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);
      vi.mocked(prisma.storedSpec.update).mockRejectedValueOnce(new Error("db down"));

      await expect(storedSpecService.toggleFavorite("spec-1", "user-1")).rejects.toThrow("db down");
    });
  });

  describe("delete", () => {
    it("deletes a spec owned by the user", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);
      vi.mocked(prisma.storedSpec.delete).mockResolvedValueOnce(mockSpec);

      await storedSpecService.delete("spec-1", "user-1");

      expect(prisma.storedSpec.delete).toHaveBeenCalledWith({
        where: { id: "spec-1" },
      });
    });

    it("throws when spec does not exist", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(null);

      await expect(storedSpecService.delete("nonexistent", "user-1")).rejects.toThrow("Not found");
    });

    it("throws when spec belongs to different user", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);

      await expect(storedSpecService.delete("spec-1", "other-user")).rejects.toThrow("Not found");
    });

    it("throws Not found on concurrent double-delete (P2025)", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);
      vi.mocked(prisma.storedSpec.delete).mockRejectedValueOnce(p2025());

      await expect(storedSpecService.delete("spec-1", "user-1")).rejects.toThrow("Not found");
    });

    it("rethrows non-P2025 delete errors", async () => {
      vi.mocked(prisma.storedSpec.findUnique).mockResolvedValueOnce(mockSpec);
      vi.mocked(prisma.storedSpec.delete).mockRejectedValueOnce(new Error("db down"));

      await expect(storedSpecService.delete("spec-1", "user-1")).rejects.toThrow("db down");
    });
  });

  describe("_enforceCapForUser", () => {
    it("does nothing when count is below cap", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(99);

      await storedSpecService._enforceCapForUser("user-1");

      expect(prisma.storedSpec.findFirst).not.toHaveBeenCalled();
    });

    it("deletes oldest unfavorited spec when at cap", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(100);
      vi.mocked(prisma.storedSpec.findFirst).mockResolvedValueOnce({
        id: "oldest",
      } as never);
      vi.mocked(prisma.storedSpec.delete).mockResolvedValueOnce(mockSpec);

      await storedSpecService._enforceCapForUser("user-1");

      expect(prisma.storedSpec.delete).toHaveBeenCalledWith({
        where: { id: "oldest" },
      });
    });

    it("handles edge case where no oldest spec is found", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(100);
      vi.mocked(prisma.storedSpec.findFirst).mockResolvedValueOnce(null);

      await storedSpecService._enforceCapForUser("user-1");

      expect(prisma.storedSpec.delete).not.toHaveBeenCalled();
    });

    it("ignores P2025 when a concurrent request already evicted the oldest spec", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(100);
      vi.mocked(prisma.storedSpec.findFirst).mockResolvedValueOnce({
        id: "oldest",
      } as never);
      vi.mocked(prisma.storedSpec.delete).mockRejectedValueOnce(p2025());

      await expect(storedSpecService._enforceCapForUser("user-1")).resolves.toBeUndefined();
    });

    it("rethrows non-P2025 errors during eviction", async () => {
      vi.mocked(prisma.storedSpec.count).mockResolvedValueOnce(100);
      vi.mocked(prisma.storedSpec.findFirst).mockResolvedValueOnce({
        id: "oldest",
      } as never);
      vi.mocked(prisma.storedSpec.delete).mockRejectedValueOnce(new Error("db down"));

      await expect(storedSpecService._enforceCapForUser("user-1")).rejects.toThrow("db down");
    });
  });
});
