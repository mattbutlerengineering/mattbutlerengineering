import type { ReservationHold } from "@mbe/types";

/**
 * The table held by a claim link. The server takes each link once, so a refresh or a second tap has
 * to find the hold here instead of claiming again (#14250). One entry, removed once it is booked,
 * given up or past its expiry. Best effort: blocked storage or junk reads as nothing held.
 */
const CLAIMED_HOLD_KEY = "mbe-claimed-hold";

/** False when storage is blocked: the hold works on this page, and only a refresh loses it. */
export function saveClaimedHold(token: string, hold: ReservationHold): boolean {
  try {
    window.localStorage.setItem(CLAIMED_HOLD_KEY, JSON.stringify({ token, hold }));
    return true;
  } catch {
    return false;
  }
}

/** False when storage is blocked, in which case nothing was stored to clear. */
export function clearClaimedHold(): boolean {
  try {
    window.localStorage.removeItem(CLAIMED_HOLD_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The hold this link claimed earlier, while it still stands. An ended one is removed. */
export function loadClaimedHold(token: string): ReservationHold | null {
  try {
    const raw = window.localStorage.getItem(CLAIMED_HOLD_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { token?: unknown; hold?: ReservationHold } | null;
    if (!saved?.hold?.sessionId || !(Date.parse(saved.hold.expiresAt) > Date.now())) {
      clearClaimedHold();
      return null;
    }
    return saved.token === token ? saved.hold : null;
  } catch {
    return null;
  }
}
