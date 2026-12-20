import type { AvailabilityBlock, DateRule } from "@mbe/types";
import { commitSave } from "./availability-commit.js";
import { loadConfigState, type StoreDb } from "./availability-config.js";
import { commitSaveV2, hasV2WriteDelegates, loadConfigStateV2 } from "./availability-config-v2.js";
import { civilDateIn } from "./availability-migration.js";
import { isV2ReadEnabled } from "./availability-snapshot-shared.js";
import { loadSectionIndex } from "./section-index.js";

/** The audit row's `kind`: History words it from `summaryDetail.code`, Undo refuses it. */
export const SECTION_CLOSURE_MATERIALISED_KIND = "section_closure_materialised";

/** Who a History entry is by: the signed-in caller of the delete. */
export interface AvailabilityActor {
  actorId: string;
  actorName?: string | null;
}

/**
 * ADR-041 Stage 4 (#12838): Before sections are deleted (the section itself, or
 * the floor plan that owns them), converts each live `AvailabilityBlock` with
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
  if (!isV2ReadEnabled() || !hasV2WriteDelegates(tx)) {
    return materialiseSectionClosuresV1(tx, input);
  }
  const dbV2 = tx;
  // Take the venue row lock early so a concurrent block save cannot miss the delete.
  await dbV2.$executeRaw`SELECT 1 FROM venues WHERE id = ${venueId} FOR UPDATE`;
  const sections = new Set(input.sectionIds);
  const state = await loadConfigStateV2(dbV2, venueId, now);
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
    dbV2,
    { venueId, ...actor, version: { current: true }, now },
    async (lockedState) => {
      const { membership } = await loadSectionIndex(dbV2, venueId);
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

/**
 * Legacy V1 section-closure materialisation retained for `AVAILABILITY_CONFIG_V2_READ=false`
 * emergency rollback and existing V1 unit tests.
 */
async function materialiseSectionClosuresV1(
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
  // The lock `commitSave`'s bump takes, taken early so the read below cannot miss a commit.
  await tx.$executeRaw`SELECT 1 FROM venues WHERE id = ${venueId} FOR UPDATE`;
  const sections = new Set(input.sectionIds);
  const live = await liveClosures(tx, venueId, sections, now);
  if (live === null || live.length === 0) return 0;

  await commitSave(tx, { venueId, ...actor, version: { current: true }, now }, async (state) => {
    const { membership } = await loadSectionIndex(tx, venueId);
    const ids = new Set(live);
    return {
      next: {
        ...state.stored,
        dateRules: state.stored.dateRules.map((rule) =>
          ids.has(rule.id) ? asTablesClosure(rule, membership) : rule
        ),
      },
      validate: "touched",
      // A closure keeps blocking what it blocked; no booking is stranded by it.
      stranded: "caller",
      kind: SECTION_CLOSURE_MATERIALISED_KIND,
      summary: `Section deleted: ${live.length === 1 ? "1 closure" : `${live.length} closures`} now close${live.length === 1 ? "s" : ""} its tables`,
      detail: { code: SECTION_CLOSURE_MATERIALISED_KIND },
    };
  });
  return live.length;
}

/** Ids of the live (open-ended, or ending today or later) closures naming one of the sections. */
async function liveClosures(
  tx: StoreDb,
  venueId: string,
  sections: ReadonlySet<string>,
  now: Date
): Promise<string[] | null> {
  const state = await loadConfigState(tx, venueId, now);
  if (!state) return null;
  const today = civilDateIn(now, state.timezone);
  return state.stored.dateRules
    .filter(
      (rule) =>
        rule.sectionId != null &&
        sections.has(rule.sectionId) &&
        (rule.endsOn == null || rule.endsOn >= today)
    )
    .map((rule) => rule.id);
}

/** The closure with its section replaced by the tables the section holds now. */
function asTablesClosure(rule: DateRule, membership: ReadonlyMap<string, readonly string[]>) {
  const { sectionId, ...plain } = rule;
  return { ...plain, tableIds: [...(membership.get(sectionId ?? "") ?? [])] } as DateRule;
}
