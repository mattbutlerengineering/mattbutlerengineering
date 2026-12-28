import { isPrismaNotFound } from "@mbe/database";
import type { Prisma, StoredSpec } from "../generated/prisma/index.js";
import { prisma } from "./database.js";

const CAP_UNFAVORITED = 100;
const NEWEST_FIRST = { createdAt: "desc" } as const;

export interface SpecRefinement {
  parentId: string | null;
  path: string;
  before: unknown;
  after: unknown;
}

export interface StoredSpecResponse {
  id: string;
  userId: string;
  prompt: string;
  kind: string;
  spec: unknown;
  rawLines: unknown;
  isFavorite: boolean;
  refinement: unknown;
  createdAt: string;
  updatedAt: string;
}

export type StoredSpecPublicResponse = Omit<StoredSpecResponse, "userId">;

export function mapStoredSpec(s: StoredSpec): StoredSpecResponse {
  return {
    id: s.id,
    userId: s.userId,
    prompt: s.prompt,
    kind: s.kind,
    spec: s.spec,
    rawLines: s.rawLines,
    isFavorite: s.isFavorite,
    refinement: s.refinement ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

// PUBLIC — omits userId. Use for endpoints reachable without auth (e.g. the
// spec permalink viewer), which have no legitimate use for the owner's
// internal user id.
export function mapStoredSpecPublic(s: StoredSpec): StoredSpecPublicResponse {
  const { userId: _userId, ...rest } = mapStoredSpec(s);
  return rest;
}

async function _enforceCapForUser(userId: string): Promise<void> {
  const unfavoritedCount = await prisma.storedSpec.count({
    where: { userId, isFavorite: false },
  });

  if (unfavoritedCount >= CAP_UNFAVORITED) {
    const oldest = await prisma.storedSpec.findFirst({
      where: { userId, isFavorite: false },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    if (oldest) {
      try {
        await prisma.storedSpec.delete({ where: { id: oldest.id } });
      } catch (err) {
        if (!isPrismaNotFound(err)) throw err;
      }
    }
  }
}

export const storedSpecService = {
  async list(userId: string): Promise<StoredSpec[]> {
    // Favorites are exempt from the eviction cap, so they are exempt from the
    // page limit too: otherwise newer specs push them out of History.
    const [favorites, recent] = await Promise.all([
      prisma.storedSpec.findMany({ where: { userId, isFavorite: true }, orderBy: NEWEST_FIRST }),
      prisma.storedSpec.findMany({
        where: { userId, isFavorite: false },
        orderBy: NEWEST_FIRST,
        take: CAP_UNFAVORITED,
      }),
    ]);
    return [...favorites, ...recent].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  },

  async getById(id: string): Promise<StoredSpec | null> {
    return prisma.storedSpec.findUnique({ where: { id } });
  },

  async create(data: {
    userId: string;
    prompt: string;
    kind: string;
    spec: unknown;
    rawLines: unknown;
    refinement?: SpecRefinement;
  }): Promise<StoredSpec> {
    const parentId = data.refinement?.parentId;
    if (parentId) {
      const parent = await prisma.storedSpec.findUnique({ where: { id: parentId } });
      if (!parent || parent.userId !== data.userId) {
        throw new Error("Not found");
      }
    }

    await _enforceCapForUser(data.userId);

    return prisma.storedSpec.create({
      data: {
        userId: data.userId,
        prompt: data.prompt,
        kind: data.kind,
        spec: data.spec as Prisma.InputJsonValue,
        rawLines: data.rawLines as Prisma.InputJsonValue,
        ...(data.refinement && { refinement: data.refinement as unknown as Prisma.InputJsonValue }),
      },
    });
  },

  async toggleFavorite(id: string, userId: string): Promise<StoredSpec> {
    const existing = await prisma.storedSpec.findUnique({ where: { id } });

    if (!existing || existing.userId !== userId) {
      throw new Error("Not found");
    }

    try {
      return await prisma.storedSpec.update({
        where: { id },
        data: { isFavorite: !existing.isFavorite },
      });
    } catch (err) {
      if (isPrismaNotFound(err)) throw new Error("Not found", { cause: err });
      throw err;
    }
  },

  async delete(id: string, userId: string): Promise<void> {
    const existing = await prisma.storedSpec.findUnique({ where: { id } });

    if (!existing || existing.userId !== userId) {
      throw new Error("Not found");
    }

    try {
      await prisma.storedSpec.delete({ where: { id } });
    } catch (err) {
      if (isPrismaNotFound(err)) throw new Error("Not found", { cause: err });
      throw err;
    }
  },

  _enforceCapForUser,
};
