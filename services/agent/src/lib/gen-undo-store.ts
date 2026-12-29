import { randomUUID } from "node:crypto";
import type { TableStatus } from "@mbe/types";

/**
 * Prior state captured right before a reversible non-availability chat write
 * (`update_table_status`, `modify_reservation`), so `POST /api/gen/agent/undo`
 * can restore the exact previous state cleanly inside the undo window (#12940).
 */
export type UndoSnapshot =
  | {
      readonly kind: "table_status";
      readonly tableId: string;
      readonly previousStatus: TableStatus;
      readonly newStatus: TableStatus;
      /** The table's `updatedAt` after the write: a full turn can end on the same status. */
      readonly writtenAt?: string | undefined;
    }
  | {
      readonly kind: "modify_reservation";
      readonly reservationId: string;
      /** Exact inverse patch for `api.reservations.update(reservationId, previous)`. */
      readonly previous: Readonly<Record<string, unknown>>;
      /**
       * The booking's status after the write, and what it left in the fields of `previous`;
       * anything else there now is a newer change.
       */
      readonly written: Readonly<Record<string, unknown>>;
    };

export interface UndoTokenRecord {
  readonly token: string;
  readonly venueId: string;
  readonly userId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly snapshot: UndoSnapshot;
  readonly reverted: boolean;
}

export interface PutUndoTokenInput {
  readonly venueId: string;
  readonly userId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly snapshot: UndoSnapshot;
}

export type ClaimRevertResult = "claimed" | "not-found" | "already-reverted";

export interface UndoTokenStore {
  put(input: PutUndoTokenInput): UndoTokenRecord;
  get(token: string): UndoTokenRecord | undefined;
  /** Atomically marks a token in-flight so concurrent Undo clicks never double-revert. */
  claimRevert(token: string): ClaimRevertResult;
  /** Permanently marks a claimed token as reverted after the upstream API succeeds. */
  completeRevert(token: string): void;
  /** Releases an in-flight claim if the upstream API fails, so staff can retry in-window. */
  releaseRevert(token: string): void;
  clear(): void;
}

interface InternalRecord {
  readonly token: string;
  readonly venueId: string;
  readonly userId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly snapshot: UndoSnapshot;
  reverted: boolean;
  inFlight: boolean;
}

const DEFAULT_MAX_ENTRIES = 2000;

export function createMemoryUndoTokenStore(maxEntries = DEFAULT_MAX_ENTRIES): UndoTokenStore {
  const entries = new Map<string, InternalRecord>();

  function prune(nowMs: number): void {
    for (const [token, record] of entries) {
      const expiresMs = Date.parse(record.expiresAt);
      if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
        entries.delete(token);
      }
    }
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  }

  return {
    put(input) {
      prune(Date.now());
      const token = `undo_${randomUUID()}`;
      const record: InternalRecord = {
        token,
        venueId: input.venueId,
        userId: input.userId,
        createdAt: input.createdAt,
        expiresAt: input.expiresAt,
        snapshot: input.snapshot,
        reverted: false,
        inFlight: false,
      };
      entries.set(token, record);
      return { ...record };
    },

    get(token) {
      const record = entries.get(token);
      return record ? { ...record } : undefined;
    },

    claimRevert(token) {
      const record = entries.get(token);
      if (!record) return "not-found";
      if (record.reverted || record.inFlight) return "already-reverted";
      record.inFlight = true;
      return "claimed";
    },

    completeRevert(token) {
      const record = entries.get(token);
      if (!record) return;
      record.inFlight = false;
      record.reverted = true;
    },

    releaseRevert(token) {
      const record = entries.get(token);
      if (!record) return;
      record.inFlight = false;
    },

    clear() {
      entries.clear();
    },
  };
}

/** Shared process-level undo token store for snapshot-backed reversible chat writes. */
export const defaultUndoTokenStore: UndoTokenStore = createMemoryUndoTokenStore();
