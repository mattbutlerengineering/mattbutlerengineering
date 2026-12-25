import type { preHandlerAsyncHookHandler } from "fastify";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const ipVenueMap = new Map<string, RateLimitEntry>();
const holdExpiryMap = new Map<string, number[]>();

const MAX_REQUESTS_PER_MINUTE = 30;
const MAX_ACTIVE_HOLDS = 3;
const WINDOW_MS = 60_000;
const HOLD_TTL_MS = 15 * 60_000;
const MAX_TRACKED_ENTRIES = 10_000;

function pruneExpiredRateLimits(now: number): void {
  for (const [k, v] of ipVenueMap) {
    if (now >= v.resetAt) ipVenueMap.delete(k);
  }
  while (ipVenueMap.size >= MAX_TRACKED_ENTRIES) {
    const oldest = ipVenueMap.keys().next().value;
    if (oldest === undefined) break;
    ipVenueMap.delete(oldest);
  }
}

function pruneExpiredHoldMap(now: number): void {
  for (const [k, list] of holdExpiryMap) {
    const active = list.filter((expiresAt) => expiresAt > now);
    if (active.length === 0) holdExpiryMap.delete(k);
    else if (active.length !== list.length) holdExpiryMap.set(k, active);
  }
  while (holdExpiryMap.size >= MAX_TRACKED_ENTRIES) {
    const oldest = holdExpiryMap.keys().next().value;
    if (oldest === undefined) break;
    holdExpiryMap.delete(oldest);
  }
}

function pruneExpiredHolds(ip: string, now = Date.now()): number[] {
  const entries = holdExpiryMap.get(ip);
  if (!entries) return [];
  const active = entries.filter((expiresAt) => expiresAt > now);
  if (active.length === 0) {
    holdExpiryMap.delete(ip);
  } else if (active.length !== entries.length) {
    holdExpiryMap.set(ip, active);
  }
  return active;
}

function getKey(ip: string, venueSlug: string): string {
  return `${ip}:${venueSlug}`;
}

function isRateLimited(ip: string, venueSlug: string): { limited: boolean; retryAfter: number } {
  const key = getKey(ip, venueSlug);
  const now = Date.now();
  const entry = ipVenueMap.get(key);

  if (!entry || now >= entry.resetAt) {
    if (!entry && ipVenueMap.size >= MAX_TRACKED_ENTRIES) {
      pruneExpiredRateLimits(now);
    }
    ipVenueMap.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return { limited: false, retryAfter: 0 };
  }

  if (entry.count >= MAX_REQUESTS_PER_MINUTE) {
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
    return { limited: true, retryAfter };
  }

  entry.count += 1;
  return { limited: false, retryAfter: 0 };
}

export function getActiveHoldCount(ip: string): number {
  return pruneExpiredHolds(ip).length;
}

export function incrementHoldCount(ip: string, ttlMs = HOLD_TTL_MS): void {
  const now = Date.now();
  const active = pruneExpiredHolds(ip, now);
  if (active.length === 0 && holdExpiryMap.size >= MAX_TRACKED_ENTRIES) {
    pruneExpiredHoldMap(now);
  }
  active.push(now + ttlMs);
  holdExpiryMap.set(ip, active);
}

export function decrementHoldCount(ip: string): void {
  const active = pruneExpiredHolds(ip);
  if (active.length <= 1) {
    holdExpiryMap.delete(ip);
  } else {
    // Drop the oldest active hold entry so active count tracks live holds cleanly.
    active.shift();
    holdExpiryMap.set(ip, active);
  }
}

export { MAX_ACTIVE_HOLDS };

export const publicRateLimitHook: preHandlerAsyncHookHandler = async (request, reply) => {
  const ip = request.ip;
  const urlParts = request.url.split("/");
  const venueIdx = urlParts.indexOf("venues");
  const venueSlug = venueIdx >= 0 ? (urlParts[venueIdx + 1]?.split("?")[0] ?? "global") : "global";

  const { limited, retryAfter } = isRateLimited(ip, venueSlug);
  if (limited) {
    reply.header("Retry-After", retryAfter);
    return reply.status(429).send({
      type: "https://httpproblems.com/http-status/429",
      title: "Too Many Requests",
      status: 429,
      detail: `Rate limit exceeded. Retry after ${retryAfter} seconds.`,
      retryAfter,
    });
  }
};

export function resetRateLimitState(): void {
  ipVenueMap.clear();
  holdExpiryMap.clear();
}
