import type { PresenceAction, PresenceFocus, PresenceMarker, SseEvent } from "@mbe/types";

/** Number of distinct staff colours the client palette offers. */
export const PRESENCE_PALETTE_SIZE = 6;

/** A user who has not heartbeated within this window is considered gone. */
export const PRESENCE_TTL_MS = 25_000;

const DEFAULT_DEBOUNCE_MS = 250;
const DEFAULT_SWEEP_INTERVAL_MS = 5_000;

/** What a heartbeat carries into the store. `name` is a display name, never an email. */
export interface PresenceInput {
  userId: string;
  name: string | null;
  focus: PresenceFocus | null;
  action: PresenceAction;
}

/**
 * Staff presence, keyed by venue then user. Behind an interface so a shared
 * backend can replace the in-memory one when reservations-api scales out.
 */
export interface PresenceStore {
  /** Record a heartbeat. Returns true when the venue's snapshot changed (TTL-only refresh: false). */
  upsert(venueId: string, input: PresenceInput): boolean;
  /** Remove entries past their TTL. Returns the venues whose snapshot changed. */
  expire(): string[];
  /** The current markers for a venue, in order of first appearance. */
  snapshot(venueId: string): PresenceMarker[];
}

interface Entry {
  marker: PresenceMarker;
  expiresAt: number;
}

interface VenuePresence {
  entries: Map<string, Entry>;
  colors: Map<string, number>;
}

function sameMarker(a: PresenceMarker, b: PresenceMarker): boolean {
  return (
    a.name === b.name &&
    a.action === b.action &&
    a.focus?.kind === b.focus?.kind &&
    a.focus?.id === b.focus?.id
  );
}

/** In-memory, never persisted. An idle venue holds no memory. */
export function createInMemoryPresenceStore(): PresenceStore {
  const venues = new Map<string, VenuePresence>();

  return {
    upsert(venueId, input) {
      const venue = venues.get(venueId) ?? { entries: new Map(), colors: new Map() };
      venues.set(venueId, venue);

      const colorIndex =
        venue.colors.get(input.userId) ?? venue.colors.size % PRESENCE_PALETTE_SIZE;
      venue.colors.set(input.userId, colorIndex);

      const marker: PresenceMarker = {
        userId: input.userId,
        name: input.name,
        colorIndex,
        focus: input.focus,
        action: input.action,
      };
      const previous = venue.entries.get(input.userId);
      venue.entries.set(input.userId, { marker, expiresAt: Date.now() + PRESENCE_TTL_MS });
      return previous === undefined || !sameMarker(previous.marker, marker);
    },

    expire() {
      const now = Date.now();
      const changed: string[] = [];
      for (const [venueId, venue] of venues) {
        let removed = false;
        for (const [userId, entry] of venue.entries) {
          if (entry.expiresAt <= now) {
            venue.entries.delete(userId);
            removed = true;
          }
        }
        if (venue.entries.size === 0) venues.delete(venueId);
        if (removed) changed.push(venueId);
      }
      return changed;
    },

    snapshot(venueId) {
      const venue = venues.get(venueId);
      return venue ? [...venue.entries.values()].map((entry) => entry.marker) : [];
    },
  };
}

export interface PresenceBroadcasterOptions {
  store: PresenceStore;
  emit: (event: SseEvent<"presence:changed">) => void;
  debounceMs?: number;
  sweepIntervalMs?: number;
}

export interface PresenceBroadcaster {
  heartbeat(venueId: string, input: PresenceInput): void;
  /** Start the TTL sweep. Idempotent. */
  start(): void;
  /** Stop the sweep and cancel pending emissions. */
  stop(): void;
}

/**
 * Emits a full venue snapshot when, and only when, it changed, debounced per
 * venue so a burst of changes sends one event.
 */
export function createPresenceBroadcaster(
  options: PresenceBroadcasterOptions
): PresenceBroadcaster {
  const {
    store,
    emit,
    debounceMs = DEFAULT_DEBOUNCE_MS,
    sweepIntervalMs = DEFAULT_SWEEP_INTERVAL_MS,
  } = options;
  const pending = new Map<string, NodeJS.Timeout>();
  let sweep: NodeJS.Timeout | null = null;

  const schedule = (venueId: string): void => {
    if (pending.has(venueId)) return;
    const timer = setTimeout(() => {
      pending.delete(venueId);
      emit({
        type: "presence:changed",
        venueId,
        timestamp: new Date().toISOString(),
        data: { users: store.snapshot(venueId) },
      });
    }, debounceMs);
    timer.unref();
    pending.set(venueId, timer);
  };

  return {
    heartbeat(venueId, input) {
      if (store.upsert(venueId, input)) schedule(venueId);
    },

    start() {
      if (sweep) return;
      sweep = setInterval(() => {
        for (const venueId of store.expire()) schedule(venueId);
      }, sweepIntervalMs);
      sweep.unref();
    },

    stop() {
      if (sweep) clearInterval(sweep);
      sweep = null;
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    },
  };
}
