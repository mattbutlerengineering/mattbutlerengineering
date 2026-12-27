import { addDays, intervalStrictlyContains } from "@mbe/availability";
import type { ClosureAlongsideV2, DateException } from "@mbe/types";

function intervalsOverlap(
  a: Pick<DateException, "startsOn" | "endsOn">,
  b: Pick<DateException, "startsOn" | "endsOn">
): boolean {
  const aEnd = a.endsOn ?? null;
  const bEnd = b.endsOn ?? null;
  if (bEnd !== null && a.startsOn > bEnd) return false;
  if (aEnd !== null && b.startsOn > aEnd) return false;
  return true;
}

/**
 * Finds the first live `DateException` that violates Invariant E1 (laminar family)
 * or Invariant E2 (at most one open-ended `use_schedule`) against `candidate`.
 */
export function findConflictingException(
  existing: readonly DateException[],
  candidate: DateException
): DateException | null {
  for (const ex of existing) {
    if (ex.deletedAt || ex.id === candidate.id) continue;
    const exOpen = ex.endsOn === null || ex.endsOn === undefined;
    const candOpen = candidate.endsOn === null || candidate.endsOn === undefined;
    if (exOpen && candOpen) return ex;
    if (!intervalsOverlap(ex, candidate)) continue;
    const nested =
      intervalStrictlyContains(ex, candidate) || intervalStrictlyContains(candidate, ex);
    if (!nested) return ex;
  }
  return null;
}

/** Builds an atomic `alongside` payload that removes the conflicting exception. */
export function buildReplaceExceptionAlongside(existing: DateException): ClosureAlongsideV2 {
  return {
    upsertExceptions: [],
    removeExceptions: [existing.id],
    upsertBlocks: [],
    removeBlocks: [],
    replaces: { kind: "exception", exception: existing },
  };
}

/**
 * What an edit of `original` sends beside its new row: `original` goes, with whatever the Manager
 * chose for another exception in the way. `original` comes first, because the server carries
 * outcomes from the first row removed.
 */
export function buildEditExceptionAlongside(
  original: DateException,
  other?: ClosureAlongsideV2
): ClosureAlongsideV2 {
  const replacing = buildReplaceExceptionAlongside(original);
  if (!other) return replacing;
  return {
    ...other,
    removeExceptions: [...replacing.removeExceptions, ...other.removeExceptions],
    replaces: replacing.replaces,
  };
}

/**
 * Builds an atomic `alongside` payload that trims the conflicting bounded/open-ended
 * exception around `incoming` (keeps the non-overlapping prefix or suffix).
 */
export function buildTrimExceptionAlongside(
  existing: DateException,
  incoming: DateException
): ClosureAlongsideV2 | null {
  if (existing.startsOn < incoming.startsOn) {
    return {
      upsertExceptions: [{ ...existing, endsOn: addDays(incoming.startsOn, -1) }],
      removeExceptions: [],
      upsertBlocks: [],
      removeBlocks: [],
    };
  }
  if (
    incoming.endsOn !== null &&
    incoming.endsOn !== undefined &&
    (existing.endsOn === null || existing.endsOn === undefined || existing.endsOn > incoming.endsOn)
  ) {
    return {
      upsertExceptions: [{ ...existing, startsOn: addDays(incoming.endsOn, 1) }],
      removeExceptions: [],
      upsertBlocks: [],
      removeBlocks: [],
    };
  }
  return null;
}

/** Splits a bounded `closed` range around a single reopened date. */
export function splitClosedRangeAroundDate(
  exception: Extract<DateException, { kind: "closed" }>,
  reopenDate: string,
  newId: (suffix: "before" | "after") => string
): Extract<DateException, { kind: "closed" }>[] {
  const pieces: Extract<DateException, { kind: "closed" }>[] = [];
  if (reopenDate > exception.startsOn) {
    pieces.push({
      ...exception,
      id: newId("before"),
      endsOn: addDays(reopenDate, -1),
    });
  }
  if (reopenDate < exception.endsOn) {
    pieces.push({
      ...exception,
      id: newId("after"),
      startsOn: addDays(reopenDate, 1),
    });
  }
  return pieces;
}

/** True when a `different_hours` exception inherits baseline hours (`services == null`). */
export function isMetadataOnlyException(ex: DateException): boolean {
  return ex.kind === "different_hours" && (ex.services === null || ex.services === undefined);
}
