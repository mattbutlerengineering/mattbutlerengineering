import { randomBytes } from "node:crypto";

/**
 * Bounded in-memory LRU + TTL working memory store for oversized read tool outputs (#13719).
 *
 * Heavy payloads are kept out-of-band under cryptographically random opaque handles (`ref_<hex>`)
 * strictly bound to `{ userId, venueId }` (ADR-052 Z4: handles are never proof of identity).
 * Defaults are sized conservatively for DigitalOcean `apps-s-1vcpu-0.5gb`:
 * - 15 min TTL
 * - 128 max entries
 * - 512 KB max per entry, room for every booking of a busy date (oversized payloads are
 *   truncated before caching)
 * - 4 MB max total cached payload bytes across the entire store
 */

export const WORKING_MEMORY_TTL_MS = 15 * 60 * 1000;
const WORKING_MEMORY_MAX_ENTRIES = 128;
const WORKING_MEMORY_MAX_BYTES_PER_ENTRY = 512 * 1024;
const WORKING_MEMORY_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
export const WORKING_MEMORY_HANDLE_THRESHOLD_BYTES = 8 * 1024;

const DEFAULT_INSPECT_LIMIT = 20;
const MAX_INSPECT_LIMIT = 50;
const MAX_AVAILABLE_FIELDS = 20;
const HANDLE_PATTERN = /^ref_[0-9a-f]{24}$/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

const NOT_FOUND_ERROR = "Reference not found.";
const EXPIRED_ERROR = "Reference expired or was evicted. Please re-fetch the data.";

export interface WorkingMemoryScope {
  readonly userId: string;
  readonly venueId: string;
}

export interface WorkingMemoryStoreOptions {
  readonly ttlMs?: number;
  readonly maxEntries?: number;
  readonly maxBytesPerEntry?: number;
  readonly maxTotalBytes?: number;
  readonly maxTombstones?: number;
  readonly now?: () => number;
}

export interface WorkingMemoryHandleInfo {
  readonly handle: string;
  readonly toolName?: string;
  readonly originalBytes: number;
  readonly cachedBytes: number;
  readonly truncated: boolean;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface WorkingMemoryEntry extends WorkingMemoryHandleInfo {
  readonly value: unknown;
}

export type WorkingMemoryLookupResult =
  | { readonly ok: true; readonly entry: WorkingMemoryEntry }
  | { readonly ok: false; readonly status: "not_found"; readonly error: string }
  | { readonly ok: false; readonly status: "expired"; readonly error: string };

export interface WorkingMemoryStore {
  put(
    scope: WorkingMemoryScope,
    value: unknown,
    meta?: { readonly toolName?: string }
  ): WorkingMemoryHandleInfo;
  get(handle: string, scope: WorkingMemoryScope): WorkingMemoryLookupResult;
  clear(): void;
  stats(): {
    readonly entries: number;
    readonly totalBytes: number;
    readonly tombstones: number;
  };
}

interface InternalEntry {
  readonly handle: string;
  readonly userId: string;
  readonly venueId: string;
  readonly toolName?: string;
  readonly serialized: string;
  readonly originalBytes: number;
  readonly cachedBytes: number;
  readonly truncated: boolean;
  readonly createdAt: number;
  readonly expiresAt: number;
}

interface Tombstone {
  readonly userId: string;
  readonly venueId: string;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasValidScope(
  scope: Partial<WorkingMemoryScope> | undefined
): scope is WorkingMemoryScope {
  return (
    typeof scope?.userId === "string" &&
    scope.userId.length > 0 &&
    typeof scope?.venueId === "string" &&
    scope.venueId.length > 0
  );
}

function scopesMatch(
  owner: { readonly userId: string; readonly venueId: string },
  caller: WorkingMemoryScope
): boolean {
  return owner.userId === caller.userId && owner.venueId === caller.venueId;
}

/** Slices `input` to at most `maxBytes` UTF-8 bytes without splitting a multi-byte character. */
function sliceUtf8(input: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const buf = Buffer.from(input, "utf8");
  if (buf.length <= maxBytes) return input;
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString("utf8");
}

function fitPreviewJson(raw: string, maxBytes: number): string {
  let target = Math.max(0, maxBytes - 32);
  while (target >= 0) {
    const candidate = JSON.stringify({ _truncated: true, preview: sliceUtf8(raw, target) });
    if (byteLength(candidate) <= maxBytes) return candidate;
    if (target === 0) break;
    target = Math.floor(target * 0.75);
  }
  const fallback = JSON.stringify(sliceUtf8(raw, Math.max(0, maxBytes - 2)));
  return byteLength(fallback) <= maxBytes ? fallback : "null";
}

function largestArrayKey(record: Record<string, unknown>): string | undefined {
  let bestKey: string | undefined;
  let bestBytes = -1;
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const val = record[key];
    if (!Array.isArray(val)) continue;
    const size = byteLength(JSON.stringify(val) ?? "[]");
    if (size > bestBytes) {
      bestBytes = size;
      bestKey = key;
    }
  }
  return bestKey;
}

function binaryFitArray(
  items: readonly unknown[],
  buildJson: (slice: unknown[]) => string,
  maxBytes: number
): string | undefined {
  const empty = buildJson([]);
  if (byteLength(empty) > maxBytes) return undefined;
  let lo = 0;
  let hi = items.length;
  let best = empty;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = buildJson(items.slice(0, mid));
    if (byteLength(candidate) <= maxBytes) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function truncateForCache(
  value: unknown,
  maxBytes: number
): {
  readonly serialized: string;
  readonly originalBytes: number;
  readonly cachedBytes: number;
  readonly truncated: boolean;
} {
  const raw = JSON.stringify(value) ?? "null";
  const originalBytes = byteLength(raw);
  if (originalBytes <= maxBytes) {
    return {
      serialized: raw,
      originalBytes,
      cachedBytes: originalBytes,
      truncated: false,
    };
  }

  let serialized: string | undefined;

  if (Array.isArray(value)) {
    serialized = binaryFitArray(value, (slice) => JSON.stringify(slice), maxBytes);
    if (serialized === "[]" && value.length > 0) {
      serialized = undefined;
    }
  } else if (isPlainObject(value)) {
    const arrayKey = largestArrayKey(value);
    if (arrayKey) {
      const items = value[arrayKey] as unknown[];
      const fitted = binaryFitArray(
        items,
        (slice) => JSON.stringify({ ...value, [arrayKey]: slice }),
        maxBytes
      );
      if (
        fitted &&
        (items.length === 0 || fitted !== JSON.stringify({ ...value, [arrayKey]: [] }))
      ) {
        serialized = fitted;
      }
    }
  }

  if (serialized === undefined) {
    serialized = fitPreviewJson(raw, maxBytes);
  }

  return {
    serialized,
    originalBytes,
    cachedBytes: byteLength(serialized),
    truncated: true,
  };
}

export function createWorkingMemoryStore(
  options: WorkingMemoryStoreOptions = {}
): WorkingMemoryStore {
  const ttlMs = options.ttlMs ?? WORKING_MEMORY_TTL_MS;
  const maxEntries = options.maxEntries ?? WORKING_MEMORY_MAX_ENTRIES;
  const maxBytesPerEntry = options.maxBytesPerEntry ?? WORKING_MEMORY_MAX_BYTES_PER_ENTRY;
  const maxTotalBytes = options.maxTotalBytes ?? WORKING_MEMORY_MAX_TOTAL_BYTES;
  const maxTombstones = options.maxTombstones ?? maxEntries * 2;
  const now = options.now ?? (() => Date.now());

  if (ttlMs <= 0) throw new RangeError("ttlMs must be positive");
  if (maxEntries <= 0) throw new RangeError("maxEntries must be positive");
  if (maxBytesPerEntry <= 0) throw new RangeError("maxBytesPerEntry must be positive");
  if (maxTotalBytes < maxBytesPerEntry) {
    throw new RangeError("maxTotalBytes must be >= maxBytesPerEntry");
  }

  // JS Map preserves insertion order; MRU items are moved to the back on read.
  const entries = new Map<string, InternalEntry>();
  // Bounded scope-bound tombstones so only the original owner learns a handle expired/evicted,
  // while cross-tenant and unknown lookups always return the exact same not_found refusal.
  const tombstones = new Map<string, Tombstone>();
  let totalBytes = 0;

  function recordTombstone(entry: InternalEntry): void {
    if (maxTombstones <= 0) return;
    tombstones.delete(entry.handle);
    tombstones.set(entry.handle, { userId: entry.userId, venueId: entry.venueId });
    while (tombstones.size > maxTombstones) {
      const oldest = tombstones.keys().next().value;
      if (oldest === undefined) break;
      tombstones.delete(oldest);
    }
  }

  function removeEntry(entry: InternalEntry, tombstone: boolean): void {
    if (entries.delete(entry.handle)) {
      totalBytes -= entry.cachedBytes;
      if (tombstone) recordTombstone(entry);
    }
  }

  function pruneExpired(currentMs: number): void {
    for (const entry of entries.values()) {
      if (entry.expiresAt <= currentMs) {
        removeEntry(entry, true);
      }
    }
  }

  function generateHandle(): string {
    let handle: string;
    do {
      handle = `ref_${randomBytes(12).toString("hex")}`;
    } while (entries.has(handle) || tombstones.has(handle));
    return handle;
  }

  function evictForSpace(incomingBytes: number): void {
    while (entries.size >= maxEntries || totalBytes + incomingBytes > maxTotalBytes) {
      const oldest = entries.values().next().value;
      if (!oldest) break;
      removeEntry(oldest, true);
    }
  }

  return {
    put(scope, value, meta) {
      if (!hasValidScope(scope)) {
        throw new TypeError("Working memory entries must be bound to non-empty userId and venueId");
      }
      const createdAt = now();
      pruneExpired(createdAt);

      const { serialized, originalBytes, cachedBytes, truncated } = truncateForCache(
        value,
        maxBytesPerEntry
      );
      evictForSpace(cachedBytes);

      const handle = generateHandle();
      const entry: InternalEntry = {
        handle,
        userId: scope.userId,
        venueId: scope.venueId,
        ...(meta?.toolName ? { toolName: meta.toolName } : {}),
        serialized,
        originalBytes,
        cachedBytes,
        truncated,
        createdAt,
        expiresAt: createdAt + ttlMs,
      };
      entries.set(handle, entry);
      totalBytes += cachedBytes;

      return {
        handle: entry.handle,
        ...(entry.toolName ? { toolName: entry.toolName } : {}),
        originalBytes: entry.originalBytes,
        cachedBytes: entry.cachedBytes,
        truncated: entry.truncated,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
      };
    },

    get(handle, scope) {
      if (!hasValidScope(scope) || !HANDLE_PATTERN.test(handle)) {
        return { ok: false, status: "not_found", error: NOT_FOUND_ERROR };
      }
      const currentMs = now();
      pruneExpired(currentMs);

      const entry = entries.get(handle);
      if (entry) {
        if (!scopesMatch(entry, scope)) {
          return { ok: false, status: "not_found", error: NOT_FOUND_ERROR };
        }
        // Promote to MRU.
        entries.delete(handle);
        entries.set(handle, entry);
        return {
          ok: true,
          entry: {
            handle: entry.handle,
            ...(entry.toolName ? { toolName: entry.toolName } : {}),
            value: JSON.parse(entry.serialized) as unknown,
            originalBytes: entry.originalBytes,
            cachedBytes: entry.cachedBytes,
            truncated: entry.truncated,
            createdAt: entry.createdAt,
            expiresAt: entry.expiresAt,
          },
        };
      }

      const tombstone = tombstones.get(handle);
      if (tombstone && scopesMatch(tombstone, scope)) {
        return { ok: false, status: "expired", error: EXPIRED_ERROR };
      }
      return { ok: false, status: "not_found", error: NOT_FOUND_ERROR };
    },

    clear() {
      entries.clear();
      tombstones.clear();
      totalBytes = 0;
    },

    stats() {
      pruneExpired(now());
      return { entries: entries.size, totalBytes, tombstones: tombstones.size };
    },
  };
}

/** Shared process-level working memory store for oversized chat read outputs (#13719). */
export const defaultWorkingMemoryStore: WorkingMemoryStore = createWorkingMemoryStore();

function projectFields(item: unknown, fields: readonly string[] | undefined): unknown {
  if (!fields || fields.length === 0 || !isPlainObject(item)) return item;
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (FORBIDDEN_KEYS.has(field)) continue;
    if (Object.hasOwn(item, field)) {
      out[field] = item[field];
    }
  }
  return out;
}

export interface InspectOptions {
  readonly collection?: string | undefined;
  readonly fields?: readonly string[] | undefined;
  readonly offset?: number | undefined;
  readonly limit?: number | undefined;
}

/**
 * Extracts a paginated, field-projected slice from a stored working memory entry.
 * Never mutates the entry and ignores unsafe property names (`__proto__`, `constructor`, `prototype`).
 */
export function inspectWorkingMemoryEntry(
  entry: WorkingMemoryEntry,
  options: InspectOptions = {}
): Record<string, unknown> {
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.min(
    MAX_INSPECT_LIMIT,
    Math.max(1, Math.floor(options.limit ?? DEFAULT_INSPECT_LIMIT))
  );
  const fields = options.fields?.filter((f) => f.length > 0 && !FORBIDDEN_KEYS.has(f));
  const base = {
    ref: entry.handle,
    ...(entry.toolName ? { tool: entry.toolName } : {}),
    truncated: entry.truncated,
  };

  if (Array.isArray(entry.value)) {
    const total = entry.value.length;
    const items = entry.value
      .slice(offset, offset + limit)
      .map((item) => projectFields(item, fields));
    return {
      ...base,
      total,
      offset,
      limit,
      hasMore: offset + items.length < total,
      items,
    };
  }

  if (isPlainObject(entry.value)) {
    if (options.collection !== undefined) {
      if (
        FORBIDDEN_KEYS.has(options.collection) ||
        !Object.hasOwn(entry.value, options.collection) ||
        !Array.isArray(entry.value[options.collection])
      ) {
        return {
          ...base,
          error: `Collection "${options.collection}" was not found in this reference.`,
        };
      }
      const arr = entry.value[options.collection] as unknown[];
      const total = arr.length;
      const items = arr.slice(offset, offset + limit).map((item) => projectFields(item, fields));
      return {
        ...base,
        collection: options.collection,
        total,
        offset,
        limit,
        hasMore: offset + items.length < total,
        items,
      };
    }

    const arrayKey = largestArrayKey(entry.value);
    if (arrayKey) {
      const arr = entry.value[arrayKey] as unknown[];
      const total = arr.length;
      const items = arr.slice(offset, offset + limit).map((item) => projectFields(item, fields));
      return {
        ...base,
        collection: arrayKey,
        total,
        offset,
        limit,
        hasMore: offset + items.length < total,
        items,
      };
    }

    return {
      ...base,
      data: projectFields(entry.value, fields),
    };
  }

  return {
    ...base,
    data: entry.value,
  };
}

function sampleAvailableFields(items: readonly unknown[]): string[] {
  const first = items.find(isPlainObject);
  if (!first) return [];
  return Object.keys(first)
    .filter((k) => !FORBIDDEN_KEYS.has(k))
    .slice(0, MAX_AVAILABLE_FIELDS);
}

/**
 * Stashes an oversized read tool result behind a scoped `ref_` handle and returns a compact
 * summary. Small results, error objects, and unscoped calls pass through untouched.
 */
export function maybeStashToolResult(
  store: WorkingMemoryStore,
  scope: Partial<WorkingMemoryScope> | undefined,
  toolName: string,
  result: unknown,
  thresholdBytes: number = WORKING_MEMORY_HANDLE_THRESHOLD_BYTES
): unknown {
  if (!hasValidScope(scope)) return result;
  if (isPlainObject(result) && typeof result.error === "string") return result;

  const raw = JSON.stringify(result);
  if (!raw || byteLength(raw) <= thresholdBytes) return result;

  const stored = store.put(scope, result, { toolName });
  let collection: string | undefined;
  let count: number | undefined;
  let availableFields: string[] | undefined;

  if (Array.isArray(result)) {
    count = result.length;
    availableFields = sampleAvailableFields(result);
  } else if (isPlainObject(result)) {
    collection = largestArrayKey(result);
    if (collection) {
      const arr = result[collection] as unknown[];
      count = arr.length;
      availableFields = sampleAvailableFields(arr);
    }
  }

  const label = collection ?? (count !== undefined ? "items" : "result");
  const countText = count !== undefined ? `${count} ${label}` : `${toolName} result`;
  const truncatedNote = stored.truncated ? " (truncated to fit cache limit)" : "";
  const summary = `Stored ${countText} (${stored.originalBytes} bytes)${truncatedNote} under handle ${stored.handle}. Use inspect_ref to read specific fields or slices.`;

  return {
    ref: stored.handle,
    tool: toolName,
    summary,
    bytes: stored.originalBytes,
    cachedBytes: stored.cachedBytes,
    truncated: stored.truncated,
    expiresAt: new Date(stored.expiresAt).toISOString(),
    ...(collection ? { collection } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(availableFields && availableFields.length > 0 ? { availableFields } : {}),
  };
}
