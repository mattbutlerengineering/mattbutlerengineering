import type {
  FloorMaterial,
  FloorPlanSection,
  PublicSection,
  CreateFloorPlanSectionRequest,
  UpdateFloorPlanSectionRequest,
  Table,
} from "@mbe/types";
import {
  CreateFloorPlanSectionRequestSchema,
  UpdateFloorPlanSectionRequestSchema,
} from "@mbe/types";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { toTable } from "./serializers.js";
import { materialiseSectionBlocks, type AvailabilityActor } from "./section-closure-materialise.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

interface PrismaFloorPlanSection {
  id: string;
  venueId: string;
  floorPlanId: string;
  name: string;
  color: string;
  displayOrder: number;
  floorMaterial: FloorMaterial | null;
  guestSelectable?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function mapSection(section: PrismaFloorPlanSection): FloorPlanSection {
  return {
    id: section.id,
    venueId: section.venueId,
    floorPlanId: section.floorPlanId,
    name: section.name,
    color: section.color,
    displayOrder: section.displayOrder,
    // `?? null` so a row read before the column existed still serialises as an
    // explicit "no floor finish" rather than dropping the key off the wire.
    floorMaterial: section.floorMaterial ?? null,
    guestSelectable: section.guestSelectable ?? false,
    createdAt: section.createdAt.toISOString(),
    updatedAt: section.updatedAt.toISOString(),
  };
}

/** Explicit order, then name for a stable tie-break (same as menus). */
const BY_ORDER = [{ displayOrder: "asc" as const }, { name: "asc" as const }];

/**
 * Every method takes the `venueId` the route already authorised and filters on
 * it explicitly, on top of the RLS backstop (ADR-026): an id belonging to
 * another venue is indistinguishable from a missing one, so callers answer 404.
 */
export const floorPlanSectionService = {
  async list(venueId: string, floorPlanId?: string): Promise<FloorPlanSection[]> {
    const sections = await prisma.floorPlanSection.findMany({
      where: { venueId, ...(floorPlanId ? { floorPlanId } : {}) },
      orderBy: BY_ORDER,
    });
    return sections.map(mapSection);
  },

  /** Guest-selectable sections on the venue's active non-archived floor plan (#10485). */
  async listPublicSelectable(venueId: string): Promise<PublicSection[]> {
    const sections = await prisma.floorPlanSection.findMany({
      where: {
        venueId,
        guestSelectable: true,
        floorPlan: { isActive: true, archivedAt: null },
      },
      orderBy: BY_ORDER,
      select: { id: true, name: true, color: true, displayOrder: true },
    });
    return sections.map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      sortOrder: s.displayOrder,
    }));
  },

  /** Whether `sectionId` is a guest-selectable section on this venue's active floor plan (#10485). */
  async isPublicSelectableSection(venueId: string, sectionId: string): Promise<boolean> {
    const section = await prisma.floorPlanSection.findFirst({
      where: {
        id: sectionId,
        venueId,
        guestSelectable: true,
        floorPlan: { isActive: true, archivedAt: null },
      },
      select: { id: true },
    });
    return section !== null;
  },

  /** `null` when the floor plan is not this venue's. */
  async create(
    venueId: string,
    data: CreateFloorPlanSectionRequest
  ): Promise<FloorPlanSection | null> {
    // Re-parsing strips unknown keys: an `id`/`venueId` smuggled into the body must never reach Prisma.
    const body = CreateFloorPlanSectionRequestSchema.parse(data);
    const floorPlan = await prisma.floorPlan.findFirst({
      where: { id: body.floorPlanId, venueId },
      select: { id: true },
    });
    if (!floorPlan) return null;
    return mapSection(await prisma.floorPlanSection.create({ data: { ...body, venueId } }));
  },

  async update(
    venueId: string,
    sectionId: string,
    data: UpdateFloorPlanSectionRequest
  ): Promise<FloorPlanSection | null> {
    const where = { id: sectionId, venueId };
    // Allowlist via the schema: a body `floorPlanId` would otherwise re-parent the section.
    const { count } = await prisma.floorPlanSection.updateMany({
      where,
      data: UpdateFloorPlanSectionRequestSchema.parse(data),
    });
    if (count === 0) return null;
    const section = await prisma.floorPlanSection.findFirst({ where });
    return section ? mapSection(section) : null;
  },

  /**
   * Its tables are kept and become unassigned (`ON DELETE SET NULL`). A live section closure keeps
   * blocking the section's tables as a plain tables closure (ADR-032), in the same transaction,
   * and History records that by `actor`.
   */
  async delete(
    venueId: string,
    sectionId: string,
    actor: AvailabilityActor,
    now: Date = new Date()
  ): Promise<boolean> {
    // Explicit transaction: bypasses the per-call auto-wrap, so set the venue ourselves.
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const owned = await tx.floorPlanSection.count({ where: { id: sectionId, venueId } });
      if (owned === 0) return false;
      await materialiseSectionBlocks(tx, { venueId, sectionIds: [sectionId], now, actor });
      const { count } = await tx.floorPlanSection.deleteMany({ where: { id: sectionId, venueId } });
      return count > 0;
    });
  },

  /**
   * Persists `displayOrder = index` for the given section ids. Returns `null`
   * (nothing written) unless every id is a distinct section of this floor plan
   * in this venue — a foreign or duplicated id fails the whole reorder.
   */
  async reorder(
    venueId: string,
    floorPlanId: string,
    ids: string[]
  ): Promise<FloorPlanSection[] | null> {
    if (ids.length === 0 || new Set(ids).size !== ids.length) return null;
    // Explicit transaction: bypasses the per-call auto-wrap, so set the venue ourselves.
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const owned = await tx.floorPlanSection.count({
        where: { id: { in: ids }, floorPlanId, venueId },
      });
      if (owned !== ids.length) return null;
      const order = Prisma.join(ids.map((id, i) => Prisma.sql`(${id}, ${i}::int)`));
      await tx.$executeRaw`
        UPDATE "floor_plan_sections" AS s
        SET display_order = v.display_order, updated_at = now()
        FROM (VALUES ${order}) AS v(id, display_order)
        WHERE s.id = v.id AND s.floor_plan_id = ${floorPlanId} AND s.venue_id = ${venueId}
      `;
      const sections = await tx.floorPlanSection.findMany({
        where: { floorPlanId, venueId },
        orderBy: BY_ORDER,
      });
      return sections.map(mapSection);
    });
  },

  /**
   * Makes `tableIds` the section's exact membership: they join it, and every
   * other table leaves it. Returns `null` (nothing written) unless the section
   * is this venue's and every table is a distinct table of the section's own
   * floor plan in this venue — a table cannot be pulled across plans or venues.
   */
  async assignTables(
    venueId: string,
    sectionId: string,
    tableIds: string[]
  ): Promise<Table[] | null> {
    const ids = [...new Set(tableIds)];
    return inVenueTransaction(prisma, venueId, async (tx) => {
      const [section] = await tx.$queryRaw<Array<{ floorPlanId: string }>>`
        SELECT floor_plan_id AS "floorPlanId"
        FROM "floor_plan_sections"
        WHERE id = ${sectionId} AND venue_id = ${venueId}
        FOR SHARE
      `;
      if (!section) return null;
      if (ids.length === 0) {
        await tx.table.updateMany({
          where: { venueId, sectionId },
          data: { sectionId: null },
        });
        return [];
      }
      const where = { id: { in: ids }, venueId, floorPlanId: section.floorPlanId };
      if ((await tx.table.count({ where })) !== ids.length) return null;
      await tx.table.updateMany({
        where: { venueId, sectionId, id: { notIn: ids } },
        data: { sectionId: null },
      });
      await tx.table.updateMany({ where, data: { sectionId } });
      const tables = await tx.table.findMany({ where: { venueId, sectionId } });
      return tables.map(toTable);
    });
  },
};
