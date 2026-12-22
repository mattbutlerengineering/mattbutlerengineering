import type { AvailabilityBlock } from "@mbe/types";
import type { StoreDb } from "./availability-config-shared.js";
import { commitSaveV2, loadConfigStateV2 } from "./availability-config-v2.js";
import { civilDateIn } from "./availability-migration.js";
import { loadSectionIndex } from "./section-index.js";

/** The audit row's `kind`: History words it from `summaryDetail.code`, Undo refuses it. */
export const SECTION_CLOSURE_MATERIALISED_KIND = "section_closure_materialised";

/** Who a History entry is by: the signed-in caller of the delete. */
export interface AvailabilityActor {
  actorId: string;
  actorName?: string | null;
}

/**
 * ADR-041: Before sections are deleted (the section itself, or the floor plan
 * that owns them), converts each live `AvailabilityBlock` with
 * `targetKind: "section"` into `targetKind: "table"` with join rows for the
 * section's current tables, clearing `sectionId` so the block keeps blocking
 * those tables after the section disappears.
 *
 * Locks `venues` before reading blocks so a concurrent block commit cannot slip
 * past the delete. Writes one non-revertable `section_closure_materialised`
 * History row and bumps `availabilityVersion` once; writes nothing when no live
 * section blocks match.
 */
export async function materialiseSectionBlocks(
  tx: StoreDb,
  input: {
    venueId: string;
    sectionIds: readonly string[];
    now: Date;
    actor: AvailabilityActor;
  }
): Promise<number> {
  const { venueId, now, actor } = input;
  if (input.sectionIds.length === 0) return 0;
  // Take the venue row lock early so a concurrent block save cannot miss the delete.
  await tx.$executeRaw`SELECT 1 FROM venues WHERE id = ${venueId} FOR UPDATE`;
  const sections = new Set(input.sectionIds);
  const state = await loadConfigStateV2(tx, venueId, now);
  if (!state) return 0;
  const today = civilDateIn(now, state.timezone);
  const liveIds = state.stored.availabilityBlocks
    .filter(
      (blk) =>
        blk.targetKind === "section" &&
        sections.has(blk.sectionId) &&
        (blk.endsOn == null || blk.endsOn >= today)
    )
    .map((blk) => blk.id);
  if (liveIds.length === 0) return 0;

  await commitSaveV2(
    tx,
    { venueId, ...actor, version: { current: true }, now },
    async (lockedState) => {
      const { membership } = await loadSectionIndex(tx, venueId);
      const ids = new Set(liveIds);
      const availabilityBlocks = lockedState.stored.availabilityBlocks.map((blk) =>
        ids.has(blk.id) ? asTableBlock(blk, membership) : blk
      );
      const availabilityBlockTables = availabilityBlocks.flatMap((b) =>
        b.targetKind === "table" && !b.deletedAt
          ? b.tableIds.map((tableId) => ({ blockId: b.id, tableId }))
          : []
      );
      return {
        next: {
          ...lockedState.stored,
          availabilityBlocks,
          availabilityBlockTables,
        },
        validate: "touched",
        stranded: "caller",
        kind: SECTION_CLOSURE_MATERIALISED_KIND,
        summary: `Section deleted: ${liveIds.length === 1 ? "1 closure" : `${liveIds.length} closures`} now close${liveIds.length === 1 ? "s" : ""} its tables`,
        detail: { code: SECTION_CLOSURE_MATERIALISED_KIND },
      };
    }
  );
  return liveIds.length;
}

function asTableBlock(
  block: AvailabilityBlock,
  membership: ReadonlyMap<string, readonly string[]>
): AvailabilityBlock {
  if (block.targetKind !== "section") return block;
  const { sectionId, targetKind: _kind, ...rest } = block;
  return {
    ...rest,
    targetKind: "table",
    tableIds: [...(membership.get(sectionId) ?? [])],
  };
}
