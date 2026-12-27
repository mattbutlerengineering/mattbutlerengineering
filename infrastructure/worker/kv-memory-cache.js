/**
 * Short-lived, per-isolate memory cache for KV values read on the request
 * path (#14055: one KV get per request exhausted the free-tier daily limit).
 *
 * The trade: a change written by another isolate, or by `wrangler kv`, is not
 * seen until the entry expires. Entries are held per KV namespace object, so
 * two bindings never share a value.
 */

function createKvMemoryCache(ttlMs) {
  const namespaces = new WeakMap();

  function entriesFor(kv) {
    if (!namespaces.has(kv)) namespaces.set(kv, new Map());
    return namespaces.get(kv);
  }

  function set(kv, key, value) {
    entriesFor(kv).set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  return {
    set,
    delete(kv, key) {
      // A marker, not a removal, so a read already in flight sees the change.
      entriesFor(kv).set(key, { expiresAt: 0 });
    },
    /** A `load` that throws is not cached: the next call reads again. */
    async read(kv, key, load) {
      const entry = entriesFor(kv).get(key);
      if (entry && Date.now() < entry.expiresAt) return entry.value;
      const value = await load();
      // Keep whatever a set() or delete() did while this read was in flight.
      if (entriesFor(kv).get(key) === entry) set(kv, key, value);
      return value;
    },
  };
}

export { createKvMemoryCache };
