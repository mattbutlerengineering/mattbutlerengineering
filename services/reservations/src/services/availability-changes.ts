import { addDays, serviceDayInstant } from "@mbe/availability";
import {
  ScheduleServiceSchema,
  type AvailabilityChangeEntry,
  type AvailabilityChangeOutcome,
  type AvailabilityChangesPage,
  type AvailabilityChangesParsed,
  type ScheduleService,
} from "@mbe/types";
import { Prisma, type PrismaClient } from "../generated/prisma/index.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { toSummary, type SaveOutcome, type StoreClient } from "./availability-config.js";
import { commitSave } from "./availability-commit.js";
import { inAvailabilityTransaction, refuse } from "./availability-refusal.js";
import { revertedDetail } from "./availability-change-detail.js";
import { returnCarriedOutcomes } from "./closure-carry-outcomes.js";
import { CONFIG_TABLES, type ConfigInverse } from "./availability-config-plan.js";
import { prisma } from "./database.js";
import { actedViaFrom, type ActedVia } from "./reservation-events.js";
import { SECTION_CLOSURE_MATERIALISED_KIND } from "./section-closure-materialise.js";

/**
 * History and undo (docs/features/venue-availability/architecture.md §
 * Availability store). `list` reads the audit rows; `revert` applies a row's
 * stored inverse as a new save through the config store's own path
 * (`commitSave`: compare-and-set, validation, stranded check, audit row), never
 * as a raw write.
 *
 * Undo is offered on the newest change only: its inverse is exact only against
 * the state that change left behind, and a change that told guests can never be
 * undone. A revert is itself a change (`kind: "revert"`, with its own inverse)
 * and is not revertable.
 */

const REVERT_KIND = "revert";

/**
 * A revert is not undoable, and neither is a section delete's materialised closure: its inverse
 * would name the section again, which no longer exists.
 */
const NOT_REVERTABLE_KINDS: ReadonlySet<string> = new Set([
  REVERT_KIND,
  SECTION_CLOSURE_MATERIALISED_KIND,
]);

const toDay = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

/**
 * The instant a venue-local civil day begins. A zone whose midnight does not exist
 * (a spring-forward at 00:00) begins the day at the first real wall time, 01:00, which is
 * the transition instant itself.
 */
function dayStart(d: string, timezone: string): Date {
  return (
    serviceDayInstant(d, 0, timezone) ??
    serviceDayInstant(d, 60, timezone) ??
    new Date(`${d}T00:00:00.000Z`)
  );
}

/** The counts a closure recorded in its meta; `null` on rows saved before they were. */
function outcomeOf(kind: string, inverse: unknown): AvailabilityChangeOutcome | null {
  if (kind !== "closure") return null;
  const meta = (inverse as { closure?: { outcome?: AvailabilityChangeOutcome } } | null)?.closure;
  return meta?.outcome ?? null;
}

function whereOf(
  venueId: string,
  query: AvailabilityChangesParsed,
  timezone: string
): Prisma.AvailabilityChangeWhereInput {
  return {
    venueId,
    ...(query.actorId ? { actorId: query.actorId } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.from || query.to
      ? {
          at: {
            ...(query.from ? { gte: dayStart(query.from, timezone) } : {}),
            ...(query.to ? { lt: dayStart(addDays(query.to, 1), timezone) } : {}),
          },
        }
      : {}),
  };
}

/**
 * The newest change that is still in force: unreverted and not itself a revert. "Newest" is the
 * version a change produced, never `at`: `at` is stamped before the venue row lock is taken, so a
 * change that waited on the lock commits a higher version with an older `at`, and its inverse is the
 * one exact against the current state. Rows from before the version was recorded (NULL) are older
 * than every versioned row, and keep their order among themselves by `at`.
 */
function newestInForce(db: Pick<StoreTx, "availabilityChange">, venueId: string) {
  return db.availabilityChange.findFirst({
    where: { venueId, revertedById: null, kind: { not: REVERT_KIND } },
    orderBy: [{ version: { sort: "desc", nulls: "last" } }, { at: "desc" }, { id: "desc" }],
    select: {
      id: true,
      actorId: true,
      at: true,
      kind: true,
      summary: true,
      summaryDetail: true,
      notifiedGuests: true,
    },
  });
}

type StoreTx = Pick<PrismaClient, "venue" | "availabilityChange">;

export async function listAvailabilityChanges(
  venueId: string,
  query: AvailabilityChangesParsed,
  client: StoreClient = prisma
): Promise<AvailabilityChangesPage | null> {
  return inVenueTransaction(client, venueId, async (tx) => {
    const db = tx as unknown as StoreTx;
    const venue = await db.venue.findUnique({
      where: { id: venueId },
      select: { id: true, ianaTimezone: true },
    });
    if (!venue) return null;
    const where = whereOf(venueId, query, venue.ianaTimezone);
    const [rows, total, newest] = await Promise.all([
      db.availabilityChange.findMany({
        where,
        orderBy: [{ at: "desc" }, { id: "desc" }],
        skip: query.offset,
        take: query.limit,
      }),
      db.availabilityChange.count({ where }),
      newestInForce(db, venueId),
    ]);
    const items: AvailabilityChangeEntry[] = rows.map((r) => ({
      ...toSummary(r),
      actorName: r.actorName ?? null,
      actedVia: actedViaFrom(r.actedVia),
      affectedFrom: toDay(r.affectedFrom),
      affectedTo: toDay(r.affectedTo),
      notifiedGuests: r.notifiedGuests,
      revertedById: r.revertedById,
      outcome: outcomeOf(r.kind, r.inverse),
      revertible:
        r.id === newest?.id &&
        !r.notifiedGuests &&
        r.revertedById == null &&
        !NOT_REVERTABLE_KINDS.has(r.kind),
    }));
    // The change Undo is on, whatever this page holds: a caller reading one row (the agent) would
    // otherwise see the newest by `at`, which after a lock-wait race is not the one in force.
    const undoable =
      newest && !newest.notifiedGuests && !NOT_REVERTABLE_KINDS.has(newest.kind)
        ? toSummary(newest)
        : null;
    return { total, offset: query.offset, items, undoable };
  });
}

export type RevertRefusalReason =
  "guests_notified" | "already_reverted" | "superseded" | "not_revertable";

export type RevertOutcome =
  SaveOutcome | { kind: "change_not_found" } | { kind: "refused"; reason: RevertRefusalReason };

const refused = (reason: RevertRefusalReason) => ({ kind: "refused" as const, reason });

/**
 * Reads the stored inverse; `null` when it is not a version this code understands. Its schedule
 * service rows go through the row schema, so an entry saved before day scope (rows without
 * `weekdays` and `dayHours`) restores as "no scope" instead of reaching the engine without them.
 */
function readInverse(value: unknown): ConfigInverse | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Partial<ConfigInverse>;
  if (v.version !== 1 || typeof v.restore !== "object" || typeof v.remove !== "object") {
    return null;
  }
  const tables = CONFIG_TABLES.every(
    (t) => Array.isArray(v.restore?.[t]) && Array.isArray(v.remove?.[t])
  );
  if (!tables) return null;
  const rows = (v.restore.scheduleServices as unknown[]).map((r) =>
    ScheduleServiceSchema.safeParse(r)
  );
  if (!rows.every((r) => r.success)) return null;
  const scheduleServices = rows.flatMap((r): ScheduleService[] => (r.success ? [r.data] : []));
  return { ...v, restore: { ...v.restore, scheduleServices } } as ConfigInverse;
}

export async function revertAvailabilityChange(
  input: {
    venueId: string;
    changeId: string;
    actorId: string;
    actorName?: string | null;
    actedVia?: ActedVia | null;
    expectedVersion: number;
    now: Date;
  },
  client: StoreClient = prisma
): Promise<RevertOutcome> {
  const { venueId, changeId, actorId, actorName, actedVia, expectedVersion, now } = input;
  return inAvailabilityTransaction<SaveOutcome, RevertOutcome>(client, venueId, (tx) =>
    commitSave(
      tx,
      { venueId, actorId, actorName, actedVia, version: { expected: expectedVersion }, now },
      async (state) => {
        const change = await tx.availabilityChange.findFirst({ where: { id: changeId, venueId } });
        if (!change) return refuse({ kind: "change_not_found" });
        if (change.revertedById) return refuse(refused("already_reverted"));
        if (NOT_REVERTABLE_KINDS.has(change.kind)) return refuse(refused("not_revertable"));
        if (change.notifiedGuests) return refuse(refused("guests_notified"));
        const newest = await newestInForce(tx, venueId);
        if (newest?.id !== change.id) return refuse(refused("superseded"));
        const inverse = readInverse(change.inverse);
        if (!inverse) return refuse(refused("not_revertable"));

        const stored = new Set(state.stored.dateRules.map((r) => r.id));
        const restore = inverse.restore;
        return {
          changes: { upsert: restore, remove: inverse.remove },
          scopeConflicts: "keep",
          // The inverse is the exact prior state: no scope-conflict skips on top.
          exact: true,
          kind: REVERT_KIND,
          summary: `Reverted: ${change.summary}`,
          detail: revertedDetail(change.summaryDetail),
          // The column exactly as it was (null included), so undoing a venue's first
          // save puts its hours back rather than projecting an empty week over them.
          operatingHours: inverse.operatingHours == null ? Prisma.DbNull : inverse.operatingHours,
          allowNoHours: true,
          revive: new Set(restore.dateRules.map((r) => r.id).filter((id) => !stored.has(id))),
          afterChange: async (db, revertId) => {
            await db.availabilityChange.update({
              where: { id: changeId },
              data: { revertedById: revertId },
            });
            // A growth that moved the old series' outcomes onto its new id gives them back.
            await returnCarriedOutcomes(db, change.inverse);
          },
        };
      }
    )
  );
}

/** The store as a domain-service record, for the `buildApp({ services })` seam. */
export const availabilityChangesService = {
  list: listAvailabilityChanges,
  revert: revertAvailabilityChange,
};
