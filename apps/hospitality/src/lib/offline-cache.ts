/**
 * offline-cache — IndexedDB-backed key/value cache for "today's" reservations
 * and floor-plan snapshot.
 *
 * Callers write here on a successful fetch/SSE snapshot and read it back when
 * a fetch fails, so an open screen keeps its data if the connection drops.
 * There is no service worker, so the app itself cannot load while offline.
 * Every entry is stamped with the time it was cached: saving a list drops
 * those over a day old, and signing out clears the store.
 */

import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Reservation, TableStatusDelta } from "@mbe/types";

/** Per-table status snapshot, as fetched by `api.tables.getStatuses` and
 * cached for offline fallback rendering by `FloorPlanCanvas` — see
 * `useTableStatuses()`. */
export type FloorPlanSnapshot = TableStatusDelta[];

interface ReservationsCacheEntry {
  venueId: string;
  date: string;
  reservations: Reservation[];
  /** Epoch ms this entry was written — surfaced to callers as the
   * "last synced" timestamp for the offline/stale-data banner. */
  cachedAt: number;
}

/** Reservations cache read result — the payload plus when it was cached. */
export interface CachedReservations {
  reservations: Reservation[];
  cachedAt: number;
}

interface FloorPlanCacheEntry {
  venueId: string;
  snapshot: FloorPlanSnapshot;
  /** Epoch ms this entry was written. */
  cachedAt: number;
}

interface OfflineCacheSchema extends DBSchema {
  reservations: {
    key: string;
    value: ReservationsCacheEntry;
  };
  floorPlanSnapshots: {
    key: string;
    value: FloorPlanCacheEntry;
  };
}

/** Exported so E2E specs can reset the cache by name (reservations.spec.ts). */
export const DB_NAME = "mbe-hospitality-offline";
const DB_VERSION = 1;
/** Short enough that a late close is gone by the next morning. An age, not a date, so a service
 * running past midnight keeps its snapshot. */
const MAX_SNAPSHOT_AGE_MS = 6 * 60 * 60 * 1000;
/** How long a saved list outlives newer ones. An age for the same reason. */
const MAX_RESERVATIONS_AGE_MS = 24 * 60 * 60 * 1000;
const RESERVATIONS_STORE = "reservations";
const FLOOR_PLAN_SNAPSHOTS_STORE = "floorPlanSnapshots";

let dbPromise: Promise<IDBPDatabase<OfflineCacheSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<OfflineCacheSchema>> {
  dbPromise ??= openDB<OfflineCacheSchema>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      db.createObjectStore(RESERVATIONS_STORE);
      db.createObjectStore(FLOOR_PLAN_SNAPSHOTS_STORE);
    },
  });
  return dbPromise;
}

function reservationsKey(venueId: string, date: string): string {
  return `${venueId}::${date}`;
}

export async function getCachedReservations(
  venueId: string,
  date: string
): Promise<CachedReservations | null> {
  const db = await getDb();
  const entry = await db.get(RESERVATIONS_STORE, reservationsKey(venueId, date));
  if (entry === undefined) return null;
  return { reservations: entry.reservations, cachedAt: entry.cachedAt };
}

export async function setCachedReservations(
  venueId: string,
  date: string,
  reservations: Reservation[]
): Promise<void> {
  const db = await getDb();
  const entry: ReservationsCacheEntry = { venueId, date, reservations, cachedAt: Date.now() };
  const tx = db.transaction(RESERVATIONS_STORE, "readwrite");
  await tx.store.put(entry, reservationsKey(venueId, date));
  // Fresh data is in, so old lists go: they hold guest details nobody needs offline (#14661).
  let cursor = await tx.store.openCursor();
  while (cursor) {
    // An entry with no `cachedAt` is of unknown age, so it goes too.
    const isRecent = entry.cachedAt - cursor.value.cachedAt <= MAX_RESERVATIONS_AGE_MS;
    if (!isRecent) await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
}

export async function getCachedFloorPlanSnapshot(
  venueId: string
): Promise<FloorPlanSnapshot | null> {
  const db = await getDb();
  const entry = await db.get(FLOOR_PLAN_SNAPSHOTS_STORE, venueId);
  // An entry with no `cachedAt` predates the age check, so its age is unknown.
  const isRecent = entry !== undefined && Date.now() - entry.cachedAt <= MAX_SNAPSHOT_AGE_MS;
  return isRecent ? entry.snapshot : null;
}

export async function setCachedFloorPlanSnapshot(
  venueId: string,
  snapshot: FloorPlanSnapshot
): Promise<void> {
  const db = await getDb();
  const entry: FloorPlanCacheEntry = {
    venueId,
    snapshot,
    cachedAt: Date.now(),
  };
  await db.put(FLOOR_PLAN_SNAPSHOTS_STORE, entry, venueId);
}

/** Drops every copy on this device, which holds guests' names and contact details. */
export async function clearOfflineCache(): Promise<void> {
  const db = await getDb();
  await Promise.all([db.clear(RESERVATIONS_STORE), db.clear(FLOOR_PLAN_SNAPSHOTS_STORE)]);
}
