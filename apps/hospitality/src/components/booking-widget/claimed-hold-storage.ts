import type { ReservationHold } from "@mbe/types";

/**
 * The tables held by claim links, by link token. The server takes each link once, so a refresh or a
 * second tap has to find the hold here instead of claiming again (#14250). An entry goes once it is
 * booked, refused or past its expiry. Best effort: blocked storage or junk reads as nothing held.
 */
const CLAIMED_HOLDS_KEY = "mbe-claimed-hold";

/** Every hold that still stands; ended ones are left out, so the next write drops them. */
function readHolds(): Record<string, ReservationHold> {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(CLAIMED_HOLDS_KEY) ?? "{}");
    return Object.fromEntries(
      Object.entries(saved as Record<string, ReservationHold>).filter(
        ([, hold]) => hold.sessionId && Date.parse(hold.expiresAt) > Date.now()
      )
    );
  } catch {
    return {};
  }
}

/** False when storage is blocked: the hold works on this page, and only a refresh loses it. */
function writeHolds(holds: Record<string, ReservationHold>): boolean {
  try {
    window.localStorage.setItem(CLAIMED_HOLDS_KEY, JSON.stringify(holds));
    return true;
  } catch {
    return false;
  }
}

export function saveClaimedHold(token: string, hold: ReservationHold): void {
  writeHolds({ ...readHolds(), [token]: hold });
}

export function clearClaimedHold(token: string): void {
  const { [token]: _ended, ...others } = readHolds();
  writeHolds(others);
}

/** The hold this link claimed earlier, while it still stands. */
export function loadClaimedHold(token: string): ReservationHold | null {
  const holds = readHolds();
  return Object.hasOwn(holds, token) ? holds[token]! : null;
}
