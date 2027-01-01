import type {
  FloorPlan,
  FloorPlanLayout,
  Table,
  TableShapeMetadata,
  CreateFloorPlanRequest,
  UpdateFloorPlanRequest,
  UpdateTablePositionRequest,
  PaginatedResponse,
} from "@mbe/types";
import {
  paginate,
  toPaginationMeta,
  isPrismaNotFound,
  isPrismaForeignKeyViolation,
} from "@mbe/database";
import { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { toTable } from "./serializers.js";
import { materialiseSectionBlocks, type AvailabilityActor } from "./section-closure-materialise.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { upcomingReservationWhere } from "./upcoming-reservation.js";
import { recordReservationEvent, toEventState } from "./reservation-events.js";

/** Prisma reports a deadlock as P2034, but one in a raw query only by its Postgres code. */
function isDeadlock(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const adapterError = err.meta?.driverAdapterError as
    { cause?: { originalCode?: unknown } } | undefined;
  return err.code === "P2034" || adapterError?.cause?.originalCode === "40P01";
}

type PrismaFloorPlan = {
  id: string;
  venueId: string;
  name: string;
  isActive: boolean;
  layoutJson: unknown;
  createdAt: Date;
  updatedAt: Date;
  tables?: PrismaTable[];
};

type PrismaTable = {
  id: string;
  name: string;
  tableNumber: string | null;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
  location: string | null;
  isActive: boolean;
  priority: number;
  status: string;
  venueId: string | null;
  floorPlanId: string | null;
  upgradeFeeCents?: number | null;
  minimumSpendCents?: number | null;
  shapeMetadata: unknown;
  createdAt: Date;
  updatedAt: Date;
};

function mapPrismaFloorPlan(floorPlan: PrismaFloorPlan): FloorPlan {
  return {
    id: floorPlan.id,
    venueId: floorPlan.venueId,
    name: floorPlan.name,
    isActive: floorPlan.isActive,
    layoutJson: floorPlan.layoutJson as FloorPlanLayout,
    tables: floorPlan.tables?.map(toTable),
    createdAt: floorPlan.createdAt.toISOString(),
    updatedAt: floorPlan.updatedAt.toISOString(),
  };
}

/**
 * A venue-unique name for each of `desired`, in order: the name itself when
 * free, else the first `candidate(name, n)` (n = 2, 3, …) nobody holds yet.
 *
 * Table names are unique per **venue** (`tables_venue_id_name_key`), not per
 * plan, and that is relied on: the agent's `resolveTable` and onboarding's
 * `launch-sequence.ts` resolve a table by name across the whole venue. So a
 * cloned table cannot keep its source's name (#8255). `T1` → `T1-2` matches the
 * scheme `apply-room-template.ts` already uses for a venue's later plans.
 */
export function venueUniqueNames(
  desired: readonly string[],
  taken: readonly string[],
  candidate: (name: string, n: number) => string
): string[] {
  const used = new Set(taken);
  return desired.map((name) => {
    let pick = used.has(name) ? candidate(name, 2) : name;
    for (let n = 3; used.has(pick); n += 1) pick = candidate(name, n);
    used.add(pick);
    return pick;
  });
}

/**
 * `deleted` and `archived` both mean the plan is gone for the caller;
 * `active` and `in_use` are refusals the route answers with a 409.
 */
export type FloorPlanDeleteOutcome =
  "deleted" | "archived" | "active" | "has_upcoming" | "in_use" | "not_found";

export class FloorPlanActivationConflictError extends Error {
  readonly code = "FLOOR_PLAN_ACTIVATION_CONFLICT";
  readonly unmatchedTables: readonly string[];

  constructor(unmatchedTables: readonly string[]) {
    super(
      `Cannot activate this floor plan: upcoming bookings or holds sit on tables with no matching table number in the new plan (${unmatchedTables.join(", ")}).`
    );
    this.name = "FloorPlanActivationConflictError";
    this.unmatchedTables = unmatchedTables;
  }
}

/**
 * Moves upcoming reservations and active holds from the currently active plan's
 * tables onto matching active tables (by `tableNumber`) in the target plan, or
 * throws {@link FloorPlanActivationConflictError} if any booked/held table or
 * joined-table combination has no unambiguous match (#15646).
 */
async function moveUpcomingBookingsToTargetPlan(
  tx: Prisma.TransactionClient,
  venueId: string,
  oldTables: readonly PrismaTable[],
  targetTables: readonly PrismaTable[]
): Promise<void> {
  if (oldTables.length === 0) return;

  const now = new Date();
  const oldTableIds = oldTables.map((t) => t.id);
  const oldById = new Map(oldTables.map((t) => [t.id, t]));

  const [upcomingReservations, activeHolds] = await Promise.all([
    tx.reservation.findMany({
      where: { venueId, ...upcomingReservationWhere(oldTableIds, now) },
      select: {
        id: true,
        tableId: true,
        status: true,
        date: true,
        startTime: true,
        endTime: true,
        partySize: true,
        combinationId: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
    }),
    tx.reservationHold.findMany({
      where: { venueId, tableId: { in: oldTableIds }, expiresAt: { gt: now } },
      select: { id: true, tableId: true },
    }),
  ]);

  if (upcomingReservations.length === 0 && activeHolds.length === 0) return;

  const numberCounts = new Map<string, number>();
  for (const t of targetTables) {
    const key = t.isActive ? t.tableNumber?.trim() : undefined;
    if (key) numberCounts.set(key, (numberCounts.get(key) ?? 0) + 1);
  }
  const targetByNumber = new Map<string, string>();
  for (const t of targetTables) {
    const key = t.isActive ? t.tableNumber?.trim() : undefined;
    if (key && numberCounts.get(key) === 1) targetByNumber.set(key, t.id);
  }

  const unmatched = new Set<string>();
  const resolveTable = (tableId: string): string | null => {
    const old = oldById.get(tableId);
    if (!old) return tableId;
    const key = old.tableNumber?.trim();
    const mapped = key ? targetByNumber.get(key) : undefined;
    if (!mapped) {
      unmatched.add(key || old.name);
      return null;
    }
    return mapped;
  };

  const needsCombos = upcomingReservations.some(
    (r) => r.combinationId !== null && r.combination?.members.some((m) => oldById.has(m.tableId))
  );
  const comboByMemberKey = new Map<string, string>();
  if (needsCombos) {
    const combos = await tx.tableCombination.findMany({
      where: { venueId, isActive: true },
      include: { members: { select: { tableId: true } } },
    });
    for (const c of combos) {
      if (c.members.length === 0) continue;
      const memberKey = [...c.members.map((m) => m.tableId)].sort().join(",");
      if (!comboByMemberKey.has(memberKey)) comboByMemberKey.set(memberKey, c.id);
    }
  }

  const holdUpdates = new Map<string, string[]>();
  for (const hold of activeHolds) {
    const mapped = resolveTable(hold.tableId);
    if (mapped && mapped !== hold.tableId) {
      const list = holdUpdates.get(mapped) ?? [];
      list.push(hold.id);
      holdUpdates.set(mapped, list);
    }
  }

  const plainResUpdates = new Map<string, string[]>();
  const comboResUpdates: Array<{ id: string; tableId: string; combinationId: string }> = [];
  const movedEvents: Array<{
    res: (typeof upcomingReservations)[number];
    newTableId: string;
  }> = [];

  for (const res of upcomingReservations) {
    const mappedTableId = resolveTable(res.tableId);
    const hasOldCombo =
      res.combinationId !== null && res.combination?.members.some((m) => oldById.has(m.tableId));

    if (hasOldCombo && res.combination) {
      const mappedMembers = res.combination.members.map((m) => resolveTable(m.tableId));
      if (mappedTableId && mappedMembers.every((id): id is string => id !== null)) {
        const comboKey = [...mappedMembers].sort().join(",");
        const mappedComboId = comboByMemberKey.get(comboKey);
        if (!mappedComboId) {
          for (const m of res.combination.members) {
            const old = oldById.get(m.tableId);
            if (old) unmatched.add(old.tableNumber?.trim() || old.name);
          }
        } else {
          comboResUpdates.push({
            id: res.id,
            tableId: mappedTableId,
            combinationId: mappedComboId,
          });
          movedEvents.push({ res, newTableId: mappedTableId });
        }
      }
    } else if (mappedTableId && mappedTableId !== res.tableId) {
      const list = plainResUpdates.get(mappedTableId) ?? [];
      list.push(res.id);
      plainResUpdates.set(mappedTableId, list);
      movedEvents.push({ res, newTableId: mappedTableId });
    }
  }

  if (unmatched.size > 0) {
    throw new FloorPlanActivationConflictError([...unmatched].sort());
  }

  for (const [newTableId, ids] of plainResUpdates) {
    await tx.reservation.updateMany({
      where: { id: { in: ids }, venueId },
      data: { tableId: newTableId },
    });
  }
  for (const move of comboResUpdates) {
    await tx.reservation.update({
      where: { id: move.id },
      data: { tableId: move.tableId, combinationId: move.combinationId },
    });
  }
  for (const [newTableId, ids] of holdUpdates) {
    await tx.reservationHold.updateMany({
      where: { id: { in: ids }, venueId },
      data: { tableId: newTableId },
    });
  }
  for (const { res, newTableId } of movedEvents) {
    await recordReservationEvent(tx, {
      reservationId: res.id,
      venueId,
      kind: "moved",
      actor: { type: "system", id: "floor-plan-activation" },
      from: toEventState(res),
      to: toEventState({ ...res, tableId: newTableId }),
    });
  }
}

/**
 * Turns the venue's active plan off, so the caller can turn another on. Locks the venue first: two
 * people switching at once would otherwise not see each other's change, leave both plans active and
 * have online booking sell both rooms (#14579).
 */
async function deactivatePlans(tx: Prisma.TransactionClient, venueId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM venues WHERE id = ${venueId} FOR NO KEY UPDATE`;
  await tx.floorPlan.updateMany({
    where: { venueId, isActive: true },
    data: { isActive: false },
  });
}

/**
 * Copies the joins (table combinations) between a cloned plan's tables onto the copy's own tables,
 * or large parties could not book once the copy is active (#14578). A join that also uses a table
 * of another plan stays with the source.
 */
async function cloneTableCombinations(
  tx: Prisma.TransactionClient,
  venueId: string,
  copyIdOf: ReadonlyMap<string, string>,
  tablesInService: boolean
): Promise<void> {
  const combinations = await tx.tableCombination.findMany({
    where: { venueId },
    include: { members: { select: { tableId: true } } },
    orderBy: { name: "asc" },
  });
  const onPlan = combinations.filter(
    (c) => c.members.length > 0 && c.members.every((m) => copyIdOf.has(m.tableId))
  );
  const names = venueUniqueNames(
    onPlan.map((c) => c.name),
    combinations.map((c) => c.name),
    (name, n) => `${name}-${n}`
  );
  for (const [i, combination] of onPlan.entries()) {
    await tx.tableCombination.create({
      data: {
        venueId,
        name: names[i]!,
        minSeats: combination.minSeats,
        maxSeats: combination.maxSeats,
        isActive: tablesInService && combination.isActive,
        members: {
          create: combination.members.map((m) => ({ venueId, tableId: copyIdOf.get(m.tableId)! })),
        },
      },
    });
  }
}

export const floorPlanService = {
  async list(page: number, limit: number, venueId?: string): Promise<PaginatedResponse<FloorPlan>> {
    const where = { archivedAt: null, ...(venueId ? { venueId } : {}) };

    const [floorPlans, total] = await Promise.all([
      prisma.floorPlan.findMany({
        where,
        ...paginate({ page, limit }),
        orderBy: { name: "asc" },
        include: { tables: true },
      }),
      prisma.floorPlan.count({ where }),
    ]);

    return {
      data: floorPlans.map(mapPrismaFloorPlan),
      pagination: toPaginationMeta(page, limit, total),
    };
  },

  /**
   * Same as {@link list}, scoped to venues the caller belongs to
   * (`VenueMembership`). Used for non-admin callers of `GET /floor-plans` so
   * they can never enumerate floor plans — including layoutJson — for a
   * venue they are not a member of (#4015).
   */
  async listForMember(
    userSub: string,
    page: number,
    limit: number,
    venueId?: string
  ): Promise<PaginatedResponse<FloorPlan>> {
    const where: Prisma.FloorPlanWhereInput = {
      archivedAt: null,
      venue: { memberships: { some: { userSub } } },
      ...(venueId ? { venueId } : {}),
    };

    const [floorPlans, total] = await Promise.all([
      prisma.floorPlan.findMany({
        where,
        ...paginate({ page, limit }),
        orderBy: { name: "asc" },
        include: { tables: true },
      }),
      prisma.floorPlan.count({ where }),
    ]);

    return {
      data: floorPlans.map(mapPrismaFloorPlan),
      pagination: toPaginationMeta(page, limit, total),
    };
  },

  async getById(id: string): Promise<FloorPlan | null> {
    const floorPlan = await prisma.floorPlan.findFirst({
      where: { id, archivedAt: null },
      include: { tables: true },
    });
    return floorPlan ? mapPrismaFloorPlan(floorPlan) : null;
  },

  async getActiveByVenueId(venueId: string): Promise<FloorPlan | null> {
    const floorPlan = await prisma.floorPlan.findFirst({
      where: { venueId, isActive: true },
      include: { tables: true },
    });
    return floorPlan ? mapPrismaFloorPlan(floorPlan) : null;
  },

  async create(data: CreateFloorPlanRequest): Promise<FloorPlan> {
    const args = {
      data: {
        venueId: data.venueId,
        name: data.name,
        isActive: data.isActive ?? false,
        layoutJson: data.layoutJson as unknown as Prisma.InputJsonValue,
      },
      include: { tables: true },
    };
    const floorPlan = data.isActive
      ? await inVenueTransaction(prisma, data.venueId, async (tx) => {
          await deactivatePlans(tx, data.venueId);
          return tx.floorPlan.create(args);
        })
      : await prisma.floorPlan.create(args);
    return mapPrismaFloorPlan(floorPlan);
  },

  async clone(id: string): Promise<FloorPlan | null> {
    const source = await prisma.floorPlan.findFirst({
      where: { id, archivedAt: null },
      include: { tables: true },
    });
    if (!source) return null;

    // Handle name collisions: find next available copy name
    const baseName = source.name;
    // Every plan name in the venue: the first copy's `Copy of …` does not start
    // with `baseName`, so a `startsWith` filter missed it and a second clone
    // reused the same name.
    const existingNames = await prisma.floorPlan.findMany({
      where: { venueId: source.venueId },
      select: { name: true },
    });
    const existingNameSet = new Set(existingNames.map((n) => n.name));

    let newName = `Copy of ${baseName}`;
    if (existingNameSet.has(newName)) {
      let copyNum = 2;
      while (existingNameSet.has(`${baseName} (Copy ${copyNum})`)) {
        copyNum++;
      }
      newName = `${baseName} (Copy ${copyNum})`;
    }

    const cloned = await inVenueTransaction(prisma, source.venueId, async (tx) => {
      // Scoped to the source floor plan's own (already-resolved) venue rather
      // than the request-scoped store, since it's more precise (ADR-026 part 6).
      const newFloorPlan = await tx.floorPlan.create({
        data: {
          venueId: source.venueId,
          name: newName,
          isActive: false,
          layoutJson: source.layoutJson as Prisma.InputJsonValue,
        },
      });

      // Each section gets a new id, so cloned tables must be repointed at the
      // copy's section, never the source plan's (#12524).
      const sourceSections = await tx.floorPlanSection.findMany({
        where: { floorPlanId: source.id },
      });
      const sectionIdMap = new Map<string, string>();
      for (const section of sourceSections) {
        const newSection = await tx.floorPlanSection.create({
          data: {
            venueId: section.venueId,
            floorPlanId: newFloorPlan.id,
            name: section.name,
            color: section.color,
            displayOrder: section.displayOrder,
            floorMaterial: section.floorMaterial,
            guestSelectable: section.guestSelectable,
          },
        });
        sectionIdMap.set(section.id, newSection.id);
      }

      if (source.tables.length > 0) {
        // Copies keep the source's flag only while the venue has an active
        // plan. With none, every active table is bookable (#8276), so an
        // active copy would double online capacity (#8255).
        const venueHasActivePlan =
          (await tx.floorPlan.count({ where: { venueId: source.venueId, isActive: true } })) > 0;
        const venueTables = await tx.table.findMany({
          where: { venueId: source.venueId },
          select: { name: true },
        });
        const copyNames = venueUniqueNames(
          source.tables.map((t) => t.name),
          venueTables.map((t) => t.name),
          (name, n) => `${name}-${n}`
        );
        await tx.table.createMany({
          data: source.tables.map((t, i) => ({
            name: copyNames[i]!,
            tableNumber: t.tableNumber,
            capacity: t.capacity,
            minCovers: t.minCovers,
            maxCovers: t.maxCovers,
            location: t.location,
            isActive: venueHasActivePlan && t.isActive,
            priority: t.priority,
            status: "AVAILABLE",
            venueId: t.venueId,
            floorPlanId: newFloorPlan.id,
            sectionId: t.sectionId ? (sectionIdMap.get(t.sectionId) ?? null) : null,
            features: t.features,
            upgradeFeeCents: t.upgradeFeeCents,
            minimumSpendCents: t.minimumSpendCents,
            shapeMetadata: t.shapeMetadata as Prisma.InputJsonValue,
          })),
        });
        const copies = await tx.table.findMany({
          where: { floorPlanId: newFloorPlan.id },
          select: { id: true, name: true },
        });
        const copyIdByName = new Map(copies.map((t) => [t.name, t.id]));
        await cloneTableCombinations(
          tx,
          source.venueId,
          new Map(source.tables.map((t, i) => [t.id, copyIdByName.get(copyNames[i]!)!])),
          venueHasActivePlan
        );
      }

      return tx.floorPlan.findUnique({
        where: { id: newFloorPlan.id },
        include: { tables: true },
      });
    });

    if (!cloned) return null;

    return mapPrismaFloorPlan(cloned);
  },

  async update(id: string, data: UpdateFloorPlanRequest): Promise<FloorPlan | null> {
    try {
      const updateData: Prisma.FloorPlanUpdateInput = {};
      if (data.name !== undefined) updateData.name = data.name;
      if (data.isActive !== undefined) updateData.isActive = data.isActive;
      if (data.layoutJson !== undefined) {
        updateData.layoutJson = data.layoutJson as unknown as Prisma.InputJsonValue;
      }

      const args = {
        where: { id, archivedAt: null },
        data: updateData,
        include: { tables: true },
      };
      if (!data.isActive) return mapPrismaFloorPlan(await prisma.floorPlan.update(args));

      const found = await prisma.floorPlan.findFirst({
        where: { id, archivedAt: null },
        select: { venueId: true },
      });
      if (!found) return null;
      const floorPlan = await inVenueTransaction(prisma, found.venueId, async (tx) => {
        await deactivatePlans(tx, found.venueId);
        return tx.floorPlan.update(args);
      });
      return mapPrismaFloorPlan(floorPlan);
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  /**
   * Deletes a floor plan in one transaction (#8254). Reservations and holds
   * reference tables with ON DELETE RESTRICT and are never deleted, so a plan
   * whose tables carry any (even cancelled or expired) history is archived
   * instead: hidden from every read, its tables taken out of service and
   * renamed so the venue can reuse their names. The active plan is refused —
   * the venue must never be left without one — and so is a plan with a booking
   * still to come, which would otherwise sit on a table no longer shown.
   */
  async delete(id: string, actor: AvailabilityActor): Promise<FloorPlanDeleteOutcome> {
    // Read through the venue-scoped client first: the explicit transaction
    // below must set app.venue_id itself (ADR-026 part 6), so it needs the venue.
    const found = await prisma.floorPlan.findFirst({
      where: { id, archivedAt: null },
      select: { venueId: true },
    });
    if (!found) return "not_found";
    const { venueId } = found;

    try {
      return await inVenueTransaction(prisma, venueId, async (tx) => {
        // The venue first, as `setActive` does, or the two would deadlock (#14579). At the strength
        // `materialiseSectionBlocks` takes below.
        await tx.$executeRaw`SELECT 1 FROM venues WHERE id = ${venueId} FOR UPDATE`;
        // Lock the plan row so a concurrent activate cannot slip in between
        // the active check and the delete.
        const [plan] = await tx.$queryRaw<Array<{ isActive: boolean; archivedAt: Date | null }>>`
          SELECT is_active AS "isActive", archived_at AS "archivedAt"
          FROM floor_plans WHERE id = ${id} FOR UPDATE
        `;
        if (!plan || plan.archivedAt) return "not_found" as const;
        if (plan.isActive) return "active" as const;

        const tables = await tx.table.findMany({
          where: { floorPlanId: id },
          select: { id: true, name: true },
        });
        const tableIds = tables.map((t) => t.id);
        const upcoming = await tx.reservation.count({
          where: upcomingReservationWhere(tableIds),
        });
        if (upcoming > 0) return "has_upcoming" as const;
        const [reservations, holds] = await Promise.all([
          tx.reservation.count({ where: { tableId: { in: tableIds } } }),
          tx.reservationHold.count({ where: { tableId: { in: tableIds } } }),
        ]);

        if (reservations + holds === 0) {
          // The plan's sections go with it (ON DELETE CASCADE): a live section closure becomes a
          // plain tables closure first (ADR-032), as when a section is deleted on its own.
          const sections = await tx.floorPlanSection.findMany({
            where: { floorPlanId: id },
            select: { id: true },
          });
          await materialiseSectionBlocks(tx, {
            venueId,
            sectionIds: sections.map((s) => s.id),
            now: new Date(),
            actor,
          });
          // Joins between these tables go with them, as a copied plan brings its own (#14578).
          await tx.tableCombination.deleteMany({
            where: {
              venueId,
              members: { some: {}, every: { tableId: { in: tableIds } } },
            },
          });
          // Tables joined to one of these no longer join, as when a table is deleted on its own.
          await tx.tableCombination.updateMany({
            where: { members: { some: { tableId: { in: tableIds } } } },
            data: { isActive: false },
          });
          await tx.table.deleteMany({ where: { floorPlanId: id } });
          await tx.floorPlan.delete({ where: { id } });
          return "deleted" as const;
        }

        const ownNames = new Set(tables.map((t) => t.name));
        const venueTables = await tx.table.findMany({ where: { venueId }, select: { name: true } });
        const archivedNames = venueUniqueNames(
          tables.map((t) => `${t.name} (archived)`),
          venueTables.map((t) => t.name).filter((name) => !ownNames.has(name)),
          (name, n) => `${name.slice(0, -")".length)} ${n})`
        );
        // One statement for every table (each needs its own name).
        const renames = Prisma.join(
          tables.map((t, i) => Prisma.sql`(${t.id}, ${archivedNames[i]!})`)
        );
        await tx.$executeRaw`
          UPDATE "tables" AS t
          SET name = v.name, is_active = false, updated_at = now()
          FROM (VALUES ${renames}) AS v(id, name)
          WHERE t.id = v.id AND t.floor_plan_id = ${id}
        `;
        await tx.floorPlan.update({ where: { id }, data: { archivedAt: new Date() } });
        return "archived" as const;
      });
    } catch (err: unknown) {
      // A booking or hold committed on one of the tables after the history
      // check: the RESTRICT FK refuses the delete. Or one deadlocked with it, as a walk-in locks its
      // table before the venue (#14579). Never surface the raw error.
      if (isPrismaForeignKeyViolation(err) || isDeadlock(err)) return "in_use";
      throw err;
    }
  },

  async setActive(id: string, venueId: string): Promise<FloorPlan | null> {
    try {
      const floorPlan = await inVenueTransaction(prisma, venueId, async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM venues WHERE id = ${venueId} FOR NO KEY UPDATE`;
        const target = await tx.floorPlan.findFirst({
          where: { id, venueId, archivedAt: null },
          include: { tables: true },
        });
        if (!target) return null;
        if (target.isActive) return target;

        const activePlans = await tx.floorPlan.findMany({
          where: { venueId, isActive: true, id: { not: id } },
          include: { tables: true },
        });
        await moveUpcomingBookingsToTargetPlan(
          tx,
          venueId,
          activePlans.flatMap((p) => p.tables),
          target.tables
        );

        await tx.floorPlan.updateMany({
          where: { venueId, isActive: true, id: { not: id } },
          data: { isActive: false },
        });
        return tx.floorPlan.update({
          where: { id, archivedAt: null },
          data: { isActive: true },
          include: { tables: true },
        });
      });
      return floorPlan ? mapPrismaFloorPlan(floorPlan) : null;
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  async updateTablePosition(
    tableId: string,
    shapeMetadata: TableShapeMetadata
  ): Promise<Table | null> {
    try {
      const table = await prisma.table.update({
        where: { id: tableId },
        data: { shapeMetadata: shapeMetadata as unknown as Prisma.InputJsonValue },
      });
      return toTable(table);
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  async bulkUpdateTablePositions(
    floorPlanId: string,
    positions: UpdateTablePositionRequest[]
  ): Promise<Table[]> {
    if (positions.length === 0) return [];

    // The route authorizes the caller against the floor plan's venue, but every
    // tableId in `positions` is caller-supplied and unverified. Without a tenant
    // predicate on the statement itself, a member of one venue can name another
    // venue's tables and re-point them at their own floor plan. Resolve the
    // owning venue here so the UPDATE below can be scoped to it.
    const floorPlan = await prisma.floorPlan.findFirst({
      where: { id: floorPlanId, archivedAt: null },
      select: { venueId: true },
    });
    if (!floorPlan) {
      throw Object.assign(new Error("Floor plan not found"), { code: "P2025" });
    }

    // Postgres does not guarantee UPDATE ... RETURNING row order matches the
    // input VALUES order. Callers (the /tables/positions route and its
    // hospitality client) key results by table id, not by array position, so
    // this is safe — do not add positional-order assumptions downstream.
    const values = Prisma.join(
      positions.map(
        (pos) => Prisma.sql`(${pos.tableId}::text, ${JSON.stringify(pos.shapeMetadata)}::jsonb)`
      )
    );

    // A raw `$queryRaw` call bypasses `venue-scoped-prisma.ts`'s per-call
    // auto-wrap (`$`-prefixed methods pass through unwrapped, on purpose —
    // see that module's doc comment) and, unlike `prisma.model.method(...)`,
    // is not itself a single implicit transaction Postgres would wrap
    // `set_config` around — so it runs inside
    // `inVenueTransaction` (ADR-026 part 6).
    const tables = await inVenueTransaction(prisma, floorPlan.venueId, async (tx) => {
      const rows = await tx.$queryRaw<PrismaTable[]>`
        UPDATE tables AS t
        SET
          floor_plan_id = ${floorPlanId},
          section_id = CASE
            WHEN t.floor_plan_id IS DISTINCT FROM ${floorPlanId} THEN NULL
            ELSE t.section_id
          END,
          shape_metadata = v.shape_metadata
        FROM (VALUES ${values}) AS v(id, shape_metadata)
        WHERE t.id = v.id AND t.venue_id = ${floorPlan.venueId}
        RETURNING
          t.id,
          t.name,
          t.table_number AS "tableNumber",
          t.capacity,
          t.min_covers AS "minCovers",
          t.max_covers AS "maxCovers",
          t.location,
          t.is_active AS "isActive",
          t.status,
          t.priority,
          t.venue_id AS "venueId",
          t.floor_plan_id AS "floorPlanId",
          t.section_id AS "sectionId",
          t.upgrade_fee_cents AS "upgradeFeeCents",
          t.minimum_spend_cents AS "minimumSpendCents",
          t.shape_metadata AS "shapeMetadata",
          t.created_at AS "createdAt",
          t.updated_at AS "updatedAt"
      `;

      // An unknown/deleted tableId — or, since the venue predicate above, one
      // belonging to another venue — simply doesn't match any row: the UPDATE
      // doesn't error, it just returns fewer rows. Fail loudly INSIDE the
      // transaction so Prisma rolls back any partial moves before returning
      // the P2025 shape that maps to 404 and triggers the client rollback path.
      if (rows.length !== positions.length) {
        throw Object.assign(new Error("One or more tables not found"), { code: "P2025" });
      }

      return rows;
    });

    return tables.map(toTable);
  },

  async assignTableToFloorPlan(
    tableId: string,
    floorPlanId: string,
    shapeMetadata?: TableShapeMetadata
  ): Promise<Table | null> {
    // The route authorizes on the body's floorPlanId, which leaves :tableId
    // caller-controlled and unchecked. Assert both sides resolve to the same
    // venue before writing, so a member of one venue cannot pull another
    // venue's table onto their own floor plan (and vice versa). A table with
    // no venue is refused too: it can never match a floor plan's venue, and
    // adopting an orphan row is the same leak by another route.
    const [existing, floorPlan] = await Promise.all([
      prisma.table.findUnique({
        where: { id: tableId },
        select: { venueId: true, floorPlanId: true },
      }),
      prisma.floorPlan.findFirst({
        where: { id: floorPlanId, archivedAt: null },
        select: { venueId: true },
      }),
    ]);
    if (!existing?.venueId || !floorPlan || existing.venueId !== floorPlan.venueId) {
      return null;
    }

    try {
      const table = await prisma.table.update({
        where: { id: tableId },
        data: {
          floorPlanId,
          ...(existing.floorPlanId !== floorPlanId ? { sectionId: null } : {}),
          shapeMetadata: shapeMetadata
            ? (shapeMetadata as unknown as Prisma.InputJsonValue)
            : undefined,
        },
      });
      return toTable(table);
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  async removeTableFromFloorPlan(tableId: string): Promise<Table | null> {
    try {
      const table = await prisma.table.update({
        where: { id: tableId },
        data: {
          floorPlanId: null,
          sectionId: null,
          shapeMetadata: Prisma.DbNull,
        },
      });
      return toTable(table);
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },
};
