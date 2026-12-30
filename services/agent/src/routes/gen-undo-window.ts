import { outcomeOfResult } from "./gen-write-outcome.js";
import type { ApiClient } from "./gen-tool-support.js";
import {
  defaultUndoTokenStore,
  type UndoSnapshot,
  type UndoTokenStore,
} from "../lib/gen-undo-store.js";

/**
 * Which agent writes can be reversed, and for how long (#12049, #12940).
 * Undoable writes are the 11 availability writes (which record an `AvailabilityChange`
 * with a stored inverse) plus `modify_reservation` (which captures prior state before
 * mutation in `UndoTokenStore`). Anything not listed here fails closed until it is
 * classified. `update_table_status` is not undoable: a table's status only moves forward,
 * so the API refuses to put the previous one back (#14895).
 */

/** How long after a change the agent's Undo is offered. */
export const UNDO_WINDOW_MS = 10 * 60 * 1000;

/** Availability tools backed by `AvailabilityChange` history in reservations-api. */
const AVAILABILITY_UNDOABLE_TOOLS: ReadonlySet<string> = new Set([
  "change_tonight_availability",
  "end_tonight_change",
  "close_dates",
  "set_special_hours",
  "reopen_closure",
  "close_repeating_days",
  "set_regular_hours",
  "pause_online_booking",
  "resume_online_booking",
  "pause_tables",
  "resume_tables",
]);

/** Non-availability tools backed by pre-mutation snapshots in `UndoTokenStore` (#12940). */
const SNAPSHOT_UNDOABLE_TOOLS: ReadonlySet<string> = new Set(["modify_reservation"]);

export const UNDOABLE_WRITE_TOOLS: ReadonlySet<string> = new Set([
  ...AVAILABILITY_UNDOABLE_TOOLS,
  ...SNAPSHOT_UNDOABLE_TOOLS,
]);

/** Internal marker carrying a tool's pre-mutation snapshot for `withUndoReport`. Stripped before returning. */
const UNDO_SNAPSHOT = Symbol("genUndoSnapshot");

export function withUndoSnapshot<T extends object>(
  result: T,
  snapshot: UndoSnapshot
): T & { readonly [UNDO_SNAPSHOT]: UndoSnapshot } {
  return { ...result, [UNDO_SNAPSHOT]: snapshot };
}

export const GUESTS_TOLD_REASON = "Guests were already told, so this can't be undone.";
const NOT_UNDOABLE_REASON = "This change can't be undone from chat.";
const NO_CHANGE_REASON = "The change was saved, but it can't be undone from chat.";

/** Tools whose whole effect reaches a guest (message, email, charge): never undoable. */
const GUEST_FACING_TOOLS: ReadonlySet<string> = new Set(["send_win_back", "notify_waitlist_party"]);

/** Allowed clock difference between this service and the reservations API. */
const CLOCK_SKEW_MS = 5000;

/** What the undo offer needs: the caller's api-client, venue and staff user id. */
export interface UndoSource {
  readonly api: ApiClient;
  readonly venueId: string | undefined;
  /** The signed-in staff user making the write; an offer is made only for their own change. */
  readonly userId: string | undefined;
  /** Test seam: store for snapshot-backed undo tokens (`modify_reservation`). */
  readonly undoStore?: UndoTokenStore | undefined;
}

export type UndoReport =
  | { readonly changeId: string; readonly expiresAt: string }
  | { readonly undoable: false; readonly reason: string };

/** True while `at` (a change's timestamp) is inside the undo window at `now`. */
export function undoWindowOpen(at: string, now: number): boolean {
  const changedAt = Date.parse(at);
  return !Number.isNaN(changedAt) && now < changedAt + UNDO_WINDOW_MS;
}

const notUndoable = (reason: string): UndoReport => ({ undoable: false, reason });

async function reportFor(
  toolName: string,
  source: UndoSource,
  now: number,
  since: number,
  snapshot: UndoSnapshot | undefined
): Promise<UndoReport> {
  if (GUEST_FACING_TOOLS.has(toolName)) return notUndoable(GUESTS_TOLD_REASON);
  if (!UNDOABLE_WRITE_TOOLS.has(toolName) || !source.venueId) {
    return notUndoable(NOT_UNDOABLE_REASON);
  }
  if (SNAPSHOT_UNDOABLE_TOOLS.has(toolName)) {
    if (!source.userId || !snapshot) return notUndoable(NO_CHANGE_REASON);
    const store = source.undoStore ?? defaultUndoTokenStore;
    const record = store.put({
      venueId: source.venueId,
      userId: source.userId,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + UNDO_WINDOW_MS).toISOString(),
      snapshot,
    });
    return {
      changeId: record.token,
      expiresAt: record.expiresAt,
    };
  }
  try {
    const page = await source.api.availability.listChanges(source.venueId, { limit: 1 });
    const newest = page.items[0];
    // A change older than this write means the write recorded nothing: never offer that one.
    if (
      !newest ||
      !undoWindowOpen(newest.at, now) ||
      Date.parse(newest.at) < since - CLOCK_SKEW_MS
    ) {
      return notUndoable(NO_CHANGE_REASON);
    }
    // The newest change must be this user's own, or a colleague's change could be offered
    // for undo when this write recorded nothing. A missing actor fails closed.
    if (!source.userId || newest.actorId !== source.userId) return notUndoable(NO_CHANGE_REASON);
    if (newest.notifiedGuests) return notUndoable(GUESTS_TOLD_REASON);
    // ADR-041 Owner default #3: pre-fold version 1 rows return `revertible: false`.
    if (newest.revertible === false) return notUndoable(NOT_UNDOABLE_REASON);
    return {
      changeId: newest.id,
      expiresAt: new Date(Date.parse(newest.at) + UNDO_WINDOW_MS).toISOString(),
    };
  } catch {
    // The save stands; only the Undo offer is lost.
    return notUndoable(NO_CHANGE_REASON);
  }
}

function extractSnapshot<T>(result: T): {
  readonly visible: T;
  readonly snapshot: UndoSnapshot | undefined;
} {
  if (typeof result !== "object" || result === null || !(UNDO_SNAPSHOT in result)) {
    return { visible: result, snapshot: undefined };
  }
  const record = result as Record<PropertyKey, unknown>;
  const snapshot = record[UNDO_SNAPSHOT] as UndoSnapshot | undefined;
  const visible = { ...result };
  delete (visible as Record<PropertyKey, unknown>)[UNDO_SNAPSHOT];
  return { visible, snapshot };
}

/**
 * A saved write's result with its `undo` report. Results that did not save
 * (refused, not executed, held, unsure) are returned as they came.
 */
export async function withUndoReport<T>(
  toolName: string,
  result: T,
  source: UndoSource,
  now: number = Date.now(),
  since: number = 0
): Promise<T | (T & { undo: UndoReport })> {
  const { visible, snapshot } = extractSnapshot(result);
  if (outcomeOfResult(visible) !== "saved") return visible;
  if ((visible as { unchanged?: unknown }).unchanged === true) return visible;
  return { ...visible, undo: await reportFor(toolName, source, now, since, snapshot) };
}
