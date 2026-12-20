import type { AvailabilityBlock } from "@mbe/types";

/**
 * An `AvailabilityBlock` after live section-membership expansion (ADR-041,
 * superseding ADR-032). Section blocks retain `targetKind: "section"` and
 * `sectionId` while carrying their current `tableIds` snapshot for Gate 8.
 */
export type ExpandedAvailabilityBlock =
  | Exclude<AvailabilityBlock, { targetKind: "section" }>
  | (Extract<AvailabilityBlock, { targetKind: "section" }> & {
      tableIds?: readonly string[];
    });

/**
 * Pure live section-membership expansion for `AvailabilityBlock(targetKind: "section")`.
 *
 * A section block stores only `sectionId` (zero `availability_block_tables` join rows).
 * Before Gate 8 runs, each section block receives the section's current `tableIds` from
 * `membership`; an unknown section blocks no tables. Pure and idempotent: expanding
 * twice yields the same result.
 */
export function expandSectionBlocks(
  blocks: readonly ExpandedAvailabilityBlock[],
  membership: ReadonlyMap<string, readonly string[]>
): ExpandedAvailabilityBlock[] {
  return blocks.map((block) =>
    block.targetKind === "section"
      ? { ...block, tableIds: [...(membership.get(block.sectionId) ?? [])] }
      : block
  );
}
