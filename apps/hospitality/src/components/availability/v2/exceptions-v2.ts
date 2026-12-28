import { addDays, intervalStrictlyContains, resolveDaySummaryV2 } from "@mbe/availability";
import type {
  AvailabilityConfigV2,
  ClosureAlongsideV2,
  DateException,
  DateExceptionServiceV2,
} from "@mbe/types";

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

/**
 * The services special hours on `span` start from: what the engine runs on its first day without
 * closures, the exception being edited, or anything that does not cover the whole span. On a weekday the week runs nothing, each service's hours on
 * another day stand in (`borrowed`), so a venue can open.
 */
export function regularServicesOn(
  config: AvailabilityConfigV2,
  span: { readonly startsOn: string; readonly endsOn: string },
  editedId?: string
): { services: DateExceptionServiceV2[]; borrowed: boolean } {
  const live = new Set(config.venueServices.filter((s) => !s.archivedAt).map((s) => s.id));
  // Only what sets hours: a closure, a pacing cap or a release time sets none.
  const dateExceptions = config.dateExceptions.filter(
    (e) =>
      e.id !== editedId &&
      e.kind !== "closed" &&
      !isMetadataOnlyException(e) &&
      e.startsOn <= span.startsOn &&
      (e.endsOn == null || e.endsOn >= span.endsOn)
  );
  const day = resolveDaySummaryV2(
    { timezone: "UTC", config: { ...config, dateExceptions, availabilityBlocks: [] } },
    span.startsOn
  );
  const winner = dateExceptions.find((e) => e.id === day.exceptionId);
  if (winner?.kind === "different_hours" && winner.services) {
    return {
      services: winner.services.services.filter((s) => live.has(s.venueServiceId)),
      borrowed: false,
    };
  }
  const week = config.weeklyScheduleServices.filter(
    (row) => row.weeklyScheduleId === day.scheduleId && live.has(row.venueServiceId)
  );
  const weekday = new Date(`${span.startsOn}T00:00:00Z`).getUTCDay();
  const today = week.filter((row) => row.weekday === weekday);
  const rows =
    today.length > 0
      ? today
      : week.filter(
          (row, i) => week.findIndex((r) => r.venueServiceId === row.venueServiceId) === i
        );
  const services = rows.map((row) => ({
    venueServiceId: row.venueServiceId,
    opensAt: row.opensAt,
    lastSeatingAt: row.lastSeatingAt,
    closesAt: row.closesAt,
    seating: row.seating,
    bookingTypes: [...row.bookingTypes],
    ...(row.rules ? { rules: row.rules } : {}),
  }));
  return { services, borrowed: today.length === 0 };
}

/** True when a `different_hours` exception inherits baseline hours (`services == null`). */
export function isMetadataOnlyException(ex: DateException): boolean {
  return ex.kind === "different_hours" && (ex.services === null || ex.services === undefined);
}
