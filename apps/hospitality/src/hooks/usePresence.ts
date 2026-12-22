import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PresenceAction, PresenceFocus, PresenceMarker } from "@mbe/types";
import { useAuth } from "@mbe/auth/react";
import { useApiClient } from "./useApiClient.js";
import { useSSEEventListener, useSSEStatus } from "./useSSESync.js";

export const PRESENCE_HEARTBEAT_MS = 10_000;
/** Trailing debounce for `viewing` focus changes so rapid hovers never burst the rate limit. */
export const PRESENCE_FOCUS_DEBOUNCE_MS = 350;
/** A snapshot that nothing has refreshed for this long is dropped (mirrors the server's TTL). */
export const PRESENCE_TTL_MS = 25_000;

interface Snapshot {
  readonly venueId: string;
  /** Server timestamp in ms: the newest wins, a replay or an older one is ignored. */
  readonly timestamp: number;
  readonly users: readonly PresenceMarker[];
}

export interface UsePresenceOptions {
  /** Active venue; `null` pauses everything. */
  venueId: string | null;
  /** A coworker's `action` just became `seating` on a table (once per transition, never for self). */
  onSeating?: (marker: PresenceMarker, tableId: string) => void;
}

export interface UsePresenceResult {
  /** Coworkers (never the caller) keyed by table id. Empty while SSE is down. */
  presence: ReadonlyMap<string, readonly PresenceMarker[]>;
  /** What this device is looking at or doing; seating sends immediately, viewing is debounced and deduped. */
  setFocus: (focus: PresenceFocus | null, action?: PresenceAction) => void;
}

interface SentPresence {
  readonly venueId: string;
  readonly focus: PresenceFocus | null;
  readonly action: PresenceAction;
}

function sameFocus(a: PresenceFocus | null, b: PresenceFocus | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.kind === b.kind && a.id === b.id;
}

function matchesSent(
  last: SentPresence | null,
  venueId: string,
  focus: PresenceFocus | null,
  action: PresenceAction
): boolean {
  return (
    last !== null &&
    last.venueId === venueId &&
    last.action === action &&
    sameFocus(last.focus, focus)
  );
}

function seatingKeys(users: readonly PresenceMarker[], ownUserId: string | null): Set<string> {
  const keys = new Set<string>();
  for (const user of users) {
    if (user.userId === ownUserId || user.action !== "seating" || user.focus?.kind !== "table") {
      continue;
    }
    keys.add(`${user.userId}:${user.focus.id}`);
  }
  return keys;
}

function groupByTable(
  users: readonly PresenceMarker[],
  ownUserId: string | null
): ReadonlyMap<string, readonly PresenceMarker[]> {
  const byTable = new Map<string, PresenceMarker[]>();
  for (const user of users) {
    if (user.userId === ownUserId || user.focus?.kind !== "table") continue;
    byTable.set(user.focus.id, [...(byTable.get(user.focus.id) ?? []), user]);
  }
  return byTable;
}

/**
 * Host Stand presence: sends this device's heartbeat and reads the venue's `presence:changed`
 * snapshots off the shared SSE stream (no second connection).
 */
export function usePresence({ venueId, onSeating }: UsePresenceOptions): UsePresenceResult {
  const api = useApiClient();
  const { user } = useAuth();
  const ownUserId = user?.id ?? null;
  const { isConnected } = useSSEStatus();

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  // Adjusted during render (not in an effect): a venue switch or a dropped connection wipes
  // the snapshot, so a reconnect shows only what the next snapshot says.
  const [scope, setScope] = useState({ venueId, isConnected });
  if (scope.venueId !== venueId || scope.isConnected !== isConnected) {
    setScope({ venueId, isConnected });
    setSnapshot(null);
  }

  const apiRef = useRef(api);
  const venueIdRef = useRef(venueId);
  const connectedRef = useRef(isConnected);
  const ownUserIdRef = useRef(ownUserId);
  const onSeatingRef = useRef(onSeating);
  const latestRef = useRef<Snapshot | null>(null);
  const focusRef = useRef<PresenceFocus | null>(null);
  const actionRef = useRef<PresenceAction>("viewing");
  const lastSentRef = useRef<SentPresence | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    apiRef.current = api;
    venueIdRef.current = venueId;
    connectedRef.current = isConnected;
    ownUserIdRef.current = ownUserId;
    onSeatingRef.current = onSeating;
  });

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const send = useCallback((venue: string, focus: PresenceFocus | null, action: PresenceAction) => {
    lastSentRef.current = { venueId: venue, focus, action };
    // Best effort: a lost heartbeat is covered by the next one and the server's TTL.
    void apiRef.current.events.presence({ venueId: venue, focus, action }).catch(() => undefined);
  }, []);

  // Heartbeat: immediately, then every interval; paused while hidden or while SSE is down.
  useEffect(() => {
    if (!venueId || !isConnected) {
      clearDebounce();
      return;
    }
    const beat = () => {
      if (document.hidden) return;
      clearDebounce();
      send(venueId, focusRef.current, actionRef.current);
    };
    beat();
    const timer = setInterval(beat, PRESENCE_HEARTBEAT_MS);
    document.addEventListener("visibilitychange", beat);
    return () => {
      clearInterval(timer);
      clearDebounce();
      document.removeEventListener("visibilitychange", beat);
    };
  }, [venueId, isConnected, send, clearDebounce]);

  // Leaving a venue (or unmounting) says "viewing, no focus" so the ring goes at once.
  useEffect(() => {
    if (!venueId) return;
    return () => {
      clearDebounce();
      focusRef.current = null;
      actionRef.current = "viewing";
      latestRef.current = null;
      send(venueId, null, "viewing");
      lastSentRef.current = null;
    };
  }, [venueId, send, clearDebounce]);

  const setFocus = useCallback(
    (focus: PresenceFocus | null, action: PresenceAction = "viewing") => {
      focusRef.current = focus;
      actionRef.current = action;
      const venue = venueIdRef.current;
      if (!venue || !connectedRef.current || document.hidden) {
        clearDebounce();
        return;
      }
      clearDebounce();
      if (action === "seating") {
        if (!matchesSent(lastSentRef.current, venue, focus, action)) {
          send(venue, focus, action);
        }
        return;
      }
      if (matchesSent(lastSentRef.current, venue, focus, action)) return;
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        if (venueIdRef.current !== venue || !connectedRef.current || document.hidden) return;
        const nextFocus = focusRef.current;
        const nextAction = actionRef.current;
        if (!matchesSent(lastSentRef.current, venue, nextFocus, nextAction)) {
          send(venue, nextFocus, nextAction);
        }
      }, PRESENCE_FOCUS_DEBOUNCE_MS);
    },
    [send, clearDebounce]
  );

  useSSEEventListener((event) => {
    // Judge the server frame itself: useSSESync stamps `venueId`/`timestamp` with the active
    // venue and receipt time, so only the `frame*` fields can reject or order a snapshot.
    if (event.type !== "presence:changed" || event.frameVenueId !== venueIdRef.current) return;
    const timestamp = Date.parse(event.frameTimestamp ?? "");
    if (Number.isNaN(timestamp)) return;
    const previous = latestRef.current;
    if (previous && previous.venueId === event.frameVenueId && timestamp <= previous.timestamp) {
      return;
    }

    const next: Snapshot = { venueId: event.frameVenueId, timestamp, users: event.data.users };
    const own = ownUserIdRef.current;
    const wasSeating = seatingKeys(previous?.users ?? [], own);
    for (const marker of next.users) {
      if (marker.focus?.kind !== "table") continue;
      if (!seatingKeys([marker], own).size) continue;
      if (!wasSeating.has(`${marker.userId}:${marker.focus.id}`)) {
        onSeatingRef.current?.(marker, marker.focus.id);
      }
    }
    latestRef.current = next;
    setSnapshot(next);
  });

  // A lost "leave" must not leave a ghost ring: with no fresher snapshot, drop it at the TTL.
  useEffect(() => {
    if (!snapshot || snapshot.users.length === 0) return;
    const timer = setTimeout(() => {
      setSnapshot((current) => (current === snapshot ? { ...snapshot, users: [] } : current));
    }, PRESENCE_TTL_MS);
    return () => clearTimeout(timer);
  }, [snapshot]);

  const presence = useMemo(
    () =>
      snapshot && snapshot.venueId === venueId && isConnected
        ? groupByTable(snapshot.users, ownUserId)
        : new Map<string, readonly PresenceMarker[]>(),
    [snapshot, venueId, isConnected, ownUserId]
  );

  return { presence, setFocus };
}
