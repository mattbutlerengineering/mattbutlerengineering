/**
 * Host Stand staff presence (ephemeral, never persisted).
 *
 * `PresenceStore` is the seam: reservations-api runs a single instance today,
 * so the in-memory implementation is correct; a shared backend can replace it
 * later without touching the route. `PresenceBroadcaster` turns store changes
 * into debounced, venue-scoped `presence:changed` snapshots.
 */

import type {
  PresenceAction,
  PresenceChangedEventData,
  PresenceFocus,
  PresenceMarker,
} from "@mbe/types";

/** Entries not refreshed within this window are dropped (heartbeat is ~10 s). */
export const PRESENCE_TTL_MS = 25_000;
/** How often stale entries are swept. */
const PRESENCE_SWEEP_INTERVAL_MS = 5_000;
/**
 * The server emits only on change, but the client drops a marker after
 * `PRESENCE_TTL_MS` with no fresher snapshot (`usePresence.ts`). A room with
 * no new heartbeats never "changes", so without a periodic rebroadcast under
 * that window a coworker's ring vanishes after it even though they're still
 * there (#12405).
 */
const PRESENCE_KEEPALIVE_MS = 20_000;
/** A burst of changes within this window sends one snapshot per venue. */
export const PRESENCE_DEBOUNCE_MS = 250;
/** Colours the client cycles through; `colorIndex` is always below this. */
export const PRESENCE_COLOR_PALETTE_SIZE = 6;

export interface PresenceUser {
  readonly userId: string;
  /** Display name, or `null`; never the email. */
  readonly name: string | null;
}

export interface PresenceInput {
  readonly focus?: PresenceFocus | null;
  readonly action?: PresenceAction;
}

export interface PresenceStore {
  /** Record a heartbeat. `changed` is false when it only refreshed the TTL. */
  heartbeat(
    venueId: string,
    user: PresenceUser,
    input: PresenceInput
  ): { readonly changed: boolean };
  /** Remove one user. Returns true when an entry was removed. */
  leave(venueId: string, userId: string): boolean;
  /** Drop expired entries; returns the venues whose snapshot changed. */
  sweep(): string[];
  /** Current markers for a venue, in order of first appearance. */
  snapshot(venueId: string): PresenceMarker[];
  /** Venues currently holding at least one entry. */
  venueIds(): string[];
}

interface Entry {
  readonly marker: PresenceMarker;
  readonly expiresAt: number;
}

interface VenuePresence {
  readonly entries: Map<string, Entry>;
  /** Colour slot per user, in order of first appearance; lives as long as the venue key. */
  readonly colors: Map<string, number>;
}

function sameMarker(a: PresenceMarker, b: PresenceMarker): boolean {
  return (
    a.name === b.name &&
    a.action === b.action &&
    a.focus?.kind === b.focus?.kind &&
    a.focus?.id === b.focus?.id
  );
}

export class InMemoryPresenceStore implements PresenceStore {
  private readonly venues = new Map<string, VenuePresence>();

  heartbeat(
    venueId: string,
    user: PresenceUser,
    input: PresenceInput
  ): { readonly changed: boolean } {
    const venue = this.venues.get(venueId) ?? { entries: new Map(), colors: new Map() };
    this.venues.set(venueId, venue);

    let slot = venue.colors.get(user.userId);
    if (slot === undefined) {
      slot = venue.colors.size;
      venue.colors.set(user.userId, slot);
    }

    const marker: PresenceMarker = {
      userId: user.userId,
      name: user.name,
      colorIndex: slot % PRESENCE_COLOR_PALETTE_SIZE,
      focus: input.focus ? { kind: input.focus.kind, id: input.focus.id } : null,
      action: input.action ?? "viewing",
    };
    const previous = venue.entries.get(user.userId);
    venue.entries.set(user.userId, { marker, expiresAt: Date.now() + PRESENCE_TTL_MS });
    return { changed: previous === undefined || !sameMarker(previous.marker, marker) };
  }

  leave(venueId: string, userId: string): boolean {
    const venue = this.venues.get(venueId);
    if (!venue || !venue.entries.delete(userId)) return false;
    this.dropIfEmpty(venueId, venue);
    return true;
  }

  sweep(): string[] {
    const now = Date.now();
    const changed: string[] = [];
    for (const [venueId, venue] of [...this.venues]) {
      let removed = false;
      for (const [userId, entry] of [...venue.entries]) {
        if (entry.expiresAt <= now) {
          venue.entries.delete(userId);
          removed = true;
        }
      }
      if (removed) changed.push(venueId);
      this.dropIfEmpty(venueId, venue);
    }
    return changed;
  }

  snapshot(venueId: string): PresenceMarker[] {
    const venue = this.venues.get(venueId);
    if (!venue) return [];
    return [...venue.entries.values()].map((entry) => ({ ...entry.marker }));
  }

  venueIds(): string[] {
    return [...this.venues.keys()];
  }

  /** Number of venues currently holding any entry (an idle venue holds none). */
  venueCount(): number {
    return this.venues.size;
  }

  private dropIfEmpty(venueId: string, venue: VenuePresence): void {
    if (venue.entries.size === 0) this.venues.delete(venueId);
  }
}

export type PresenceEmit = (venueId: string, data: PresenceChangedEventData) => void;

/** Debounces per venue and emits a full snapshot only when something changed. */
export class PresenceBroadcaster {
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private keepaliveTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: PresenceStore,
    private readonly emit: PresenceEmit
  ) {}

  heartbeat(venueId: string, user: PresenceUser, input: PresenceInput): void {
    if (this.store.heartbeat(venueId, user, input).changed) this.schedule(venueId);
  }

  sweep(): void {
    for (const venueId of this.store.sweep()) this.schedule(venueId);
  }

  /** Rebroadcast every occupied venue's current snapshot, quiet room or not (#12405). */
  keepalive(): void {
    for (const venueId of this.store.venueIds()) this.schedule(venueId);
  }

  /** Begin the TTL sweep and keepalive. Both intervals are unref'd so neither holds the process open. */
  start(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => this.sweep(), PRESENCE_SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
    this.keepaliveTimer = setInterval(() => this.keepalive(), PRESENCE_KEEPALIVE_MS);
    this.keepaliveTimer.unref();
  }

  stop(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
  }

  private schedule(venueId: string): void {
    if (this.pending.has(venueId)) return;
    const timer = setTimeout(() => {
      this.pending.delete(venueId);
      this.emit(venueId, { users: this.store.snapshot(venueId) });
    }, PRESENCE_DEBOUNCE_MS);
    timer.unref();
    this.pending.set(venueId, timer);
  }
}
